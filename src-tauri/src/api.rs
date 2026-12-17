//! One command serves the whole `Api` interface (src/shared/api.ts): the renderer sends the
//! method name and its positional arguments, as the Electron preload did. Port of the
//! handlers in src/main/index.ts.

use crate::git::{self, AutoStash};
use crate::git_rpc::{to_json, Args};
use crate::history::{self, DiscardArgs, Kind, Move, RecordOpts};
use crate::paths::{basename, is_wsl_path, normalize_wsl_path, parse_wsl_path, posix_join, repo_join, safe_rel, to_unc};
use crate::providers::{self, PullRequest};
use crate::remote_url::parse_remote_url;
use crate::settings::{self, SYSTEM};
use serde::Serialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

type Result<T> = std::result::Result<T, String>;

pub const REPO_URL: &str = "https://github.com/X1ZERO/squidgit";

#[tauri::command]
pub async fn api(app: AppHandle, method: String, args: Vec<Value>) -> Result<Value> {
    let result = dispatch(&app, &method, &args).await?;
    let repo = args.first().and_then(Value::as_str);
    if let Some(repo) = repo.filter(|_| MOVES_HEAD.contains(&method.as_str())) {
        if settings::prefs().submodules == "auto" {
            // the main operation already succeeded; a submodule problem is only a warning
            if let Err(e) = git::sync_submodules_after_change(repo).await {
                let first = e.lines().next().unwrap_or("").to_string();
                notify(&app, &format!("Done, but updating submodules failed: {first}"), "error");
            }
        }
    }
    Ok(result)
}

/// Operations that move HEAD or the working tree. Afterwards, submodules follow (Settings → Submodules).
const MOVES_HEAD: &[&str] = &[
    "checkout", "checkoutRemoteBranch", "checkoutPullRequest", "pull", "merge", "rebase", "mergeInto",
    "rebaseBranch", "reset", "continueOperation", "cherryPick", "revert", "undo", "redo",
];

/// Api methods that call the git layer with the same arguments (src/main/index.ts maps
/// them straight to git.ts too).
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

pub fn notify(app: &AppHandle, text: &str, kind: &str) {
    let _ = app.emit("app-toast", json!({ "text": text, "kind": kind }));
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RepoInfo {
    path: String,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    wsl_distro: Option<String>,
}

fn info(path: &str) -> RepoInfo {
    match parse_wsl_path(path) {
        Some(w) => RepoInfo {
            path: path.into(),
            name: w.linux.split('/').filter(|s| !s.is_empty()).last().unwrap_or(&w.distro).to_string(),
            wsl_distro: Some(w.distro),
        },
        None => RepoInfo { path: path.into(), name: basename(path), wsl_distro: None },
    }
}

async fn open_repo(path: &str) -> Result<RepoInfo> {
    let p = normalize_wsl_path(path);
    let root = match git::repo_root(&p).await {
        Ok(r) => r,
        // keep useful WSL errors (git missing in distro, WSL not installed)
        Err(e) if is_wsl_path(&p) && (e.contains("WSL") || e.contains("distro")) => return Err(e),
        Err(_) => return Err(format!("Not a git repository: {path}")),
    };
    settings::add_recent(&root)?;
    Ok(info(&root))
}

async fn repo_summary(path: &str) -> Value {
    let base = to_json(info(path)).unwrap_or_default();
    let r: Result<Value> = async {
        let (st, stashes, last) = tokio::join!(git::status(path), git::stashes(path), git::log(path, 1));
        let st = st?;
        let stashes = stashes?;
        let last = last.unwrap_or_default();
        Ok(json!({
            "branch": st.branch,
            "head": st.head,
            "upstream": st.upstream,
            "ahead": st.ahead,
            "behind": st.behind,
            "changes": st.files.len(),
            "conflicts": st.files.iter().filter(|f| f.conflicted).count(),
            "operation": st.operation,
            "stashes": stashes.len(),
            "lastCommit": last.first().map(|c| json!({ "subject": c.subject, "date": c.date })),
        }))
    }
    .await;
    let extra = r.unwrap_or_else(|e| {
        json!({
            "branch": null, "head": null, "upstream": null, "ahead": 0, "behind": 0, "changes": 0,
            "conflicts": 0, "operation": null, "stashes": 0, "lastCommit": null, "error": e,
        })
    });
    let mut out = base.as_object().cloned().unwrap_or_default();
    out.extend(extra.as_object().cloned().unwrap_or_default());
    Value::Object(out)
}

fn short(msg: &str) -> String {
    let first = msg.lines().next().unwrap_or("").trim();
    if first.chars().count() > 48 {
        format!("{}…", first.chars().take(47).collect::<String>())
    } else {
        first.to_string()
    }
}

fn short_ref(r: &str) -> &str {
    if r.len() == 40 {
        &r[..7]
    } else {
        r
    }
}

/// Apply an account's commit identity to a repo (only if the account has one).
async fn apply_identity(repo: &str, account_id: &str) -> Result<()> {
    if let Some(acc) = settings::account_by_id(account_id) {
        if !acc.public.name.is_empty() {
            git::run(repo, &["config", "user.name", &acc.public.name]).await?;
        }
        if !acc.public.email.is_empty() {
            git::run(repo, &["config", "user.email", &acc.public.email]).await?;
        }
    }
    Ok(())
}

fn auto_stash() -> AutoStash {
    settings::prefs().auto_stash
}

/// `history::record` around an Api method, returning its result as JSON.
async fn rec<T: Serialize, F, Fut>(repo: &str, label: String, kind: Kind, opts: RecordOpts, f: F) -> Result<Value>
where
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = Result<T>>,
{
    to_json(history::record(repo, &label, kind, opts, f).await?)
}

/// `wsl.exe -l -q` prints UTF-16LE with NULs.
async fn wsl_distros() -> Vec<String> {
    if !cfg!(windows) {
        return vec![];
    }
    let mut cmd = tokio::process::Command::new("wsl.exe");
    cmd.args(["-l", "-q"]);
    git::hide_window(&mut cmd);
    let Ok(out) = cmd.output().await else { return vec![] };
    if !out.status.success() {
        return vec![];
    }
    let units: Vec<u16> = out.stdout.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    String::from_utf16_lossy(&units)
        .replace('\0', "")
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.to_lowercase().starts_with("docker-desktop"))
        .map(String::from)
        .collect()
}

async fn wsl_home(distro: &str) -> Result<String> {
    let exe = std::env::var("SQUIDGIT_WSL_EXE").unwrap_or_else(|_| "wsl.exe".into());
    let mut cmd = tokio::process::Command::new(exe);
    cmd.args(["-d", distro, "--exec", "sh", "-c", "printf %s \"$HOME\""]);
    git::hide_window(&mut cmd);
    let out = cmd.output().await.map_err(|e| format!("Could not reach WSL distro {distro}: {e}"))?;
    if !out.status.success() {
        return Err(format!("Could not reach WSL distro {distro}: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    let home = String::from_utf8_lossy(&out.stdout).trim().to_string();
    Ok(to_unc(distro, if home.is_empty() { "/" } else { &home }))
}

/// App tests (tests/e2e) set SQUIDGIT_E2E: no native file pickers, browsers or file managers open.
pub fn e2e() -> bool {
    std::env::var_os("SQUIDGIT_E2E").is_some()
}

async fn pick(app: &AppHandle, default_path: Option<String>, folder: bool) -> Option<String> {
    if e2e() {
        return None;
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut d = app.dialog().file();
    if let Some(p) = default_path.filter(|p| !p.is_empty()) {
        d = d.set_directory(p);
    }
    let done = move |r: Option<tauri_plugin_dialog::FilePath>| {
        let _ = tx.send(r.map(|f| f.to_string()));
    };
    if folder {
        d.pick_folder(done);
    } else {
        d.pick_file(done);
    }
    rx.await.ok().flatten()
}

/// Open a repo file in the editor from Settings (or the system default app); line is 1-based.
fn open_in_editor(app: &AppHandle, repo: &str, path: &str, line: Option<u64>) -> Result<()> {
    let rel = safe_rel(path)?;
    let file = repo_join(repo, &rel);
    let cmd = settings::prefs().editor.trim().to_string();
    if cmd.is_empty() {
        return app.opener().open_path(&file, None::<&str>).map_err(|e| e.to_string());
    }
    // split like the TS version: quoted parts or runs of non-spaces
    let parts: Vec<String> = regex::Regex::new(r#""[^"]*"|\S+"#)
        .unwrap()
        .find_iter(&cmd)
        .map(|m| m.as_str().trim_matches('"').to_string())
        .collect();
    let (bin, extra) = parts.split_first().ok_or("No editor command")?;
    // "code", "cursor", "windsurf", "subl" understand file:line; others just get the file
    let vs_like = regex::Regex::new(r"(?i)(^|[\\/])(code|code-insiders|cursor|windsurf|codium)(\.cmd|\.exe)?$").unwrap().is_match(bin);
    let target: Vec<String> = match line {
        Some(l) if vs_like => vec!["-g".into(), format!("{file}:{l}")],
        Some(l) if bin.to_lowercase().contains("subl") => vec![format!("{file}:{l}")],
        _ => vec![file],
    };
    let args: Vec<String> = extra.iter().cloned().chain(target).collect();
    let spawned = if cfg!(windows) {
        // Windows editors are often .cmd shims, which need a shell; quote everything for it.
        let line = std::iter::once(bin.clone()).chain(args).map(|a| format!("\"{}\"", a.replace('"', ""))).collect::<Vec<_>>().join(" ");
        let mut c = std::process::Command::new("cmd");
        c.args(["/C", &line]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000);
        }
        c.spawn()
    } else {
        std::process::Command::new(bin).args(&args).spawn()
    };
    spawned.map(|_| ()).map_err(|e| format!("Couldn't start \"{bin}\": {e}. Check the editor command in Settings."))
}

fn report_problem(app: &AppHandle) -> Result<()> {
    if e2e() {
        return Ok(());
    }
    let system = format!(
        "Squidgit {} · {} {} · Tauri {}",
        app.package_info().version,
        crate::node_platform(),
        node_arch(),
        tauri::VERSION
    );
    let body = [
        "**What happened?**",
        "",
        "",
        "**What did you expect?**",
        "",
        "",
        "**Steps to reproduce**",
        "1. ",
        "",
        "---",
        &system,
    ]
    .join("\n");
    let url = format!("{REPO_URL}/issues/new?body={}", urlencoding::encode(&body));
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

async fn repo_accounts(repo: &str) -> Result<Value> {
    let remotes = git::remotes(repo).await?;
    let mut by_host: Vec<(String, Vec<String>)> = Vec::new();
    for r in remotes {
        let url = if r.push_url.is_empty() { &r.fetch_url } else { &r.push_url };
        let Some(host) = parse_remote_url(url).map(|p| p.host) else { continue };
        match by_host.iter_mut().find(|(h, _)| *h == host) {
            Some((_, names)) => names.push(r.name),
            None => by_host.push((host, vec![r.name])),
        }
    }
    let map = settings::repo_account_map(repo);
    let list: Vec<Value> = by_host
        .into_iter()
        .map(|(host, names)| {
            if map.get(&host).map(String::as_str) == Some(SYSTEM) {
                return json!({ "host": host, "remotes": names, "accountId": SYSTEM, "auto": false });
            }
            let (account, auto) = settings::resolve_account(Some(repo), &host);
            json!({ "host": host, "remotes": names, "accountId": account.map(|a| a.public.id), "auto": auto })
        })
        .collect();
    Ok(Value::Array(list))
}

async fn dispatch(app: &AppHandle, method: &str, args: &[Value]) -> Result<Value> {
    if GIT_PASS_THROUGH.contains(&method) {
        return crate::git_rpc::call(method, args).await.unwrap_or_else(|| Err(format!("{method}: no git function")));
    }
    let a = Args(args);
    match method {
        // ------------------------------------------------ repositories
        "pickFolder" => to_json(pick(app, a.opt_str(0), true).await),
        "pickFile" => to_json(pick(app, a.opt_str(0), false).await),
        "recentRepos" => {
            // WSL paths are kept even when the distro isn't running (checking would start it)
            let list: Vec<RepoInfo> = settings::recent_repos()
                .iter()
                .filter(|p| is_wsl_path(p) || std::path::Path::new(p).exists())
                .map(|p| info(p))
                .collect();
            to_json(list)
        }
        "openRepo" => to_json(open_repo(&a.str(0)?).await?),
        "forgetRepo" => to_json(settings::forget_recent(&a.str(0)?)?),
        "initRepo" => {
            let path = a.str(0)?;
            git::init(&path).await?;
            to_json(open_repo(&path).await?)
        }
        "cloneRepo" => {
            let (url, target_dir, account_id) = (a.str(0)?, a.str(1)?, a.opt_str(2));
            let submodules = args.get(3).and_then(Value::as_bool) != Some(false);
            let account = account_id.as_deref().and_then(settings::account_by_id);
            let target = normalize_wsl_path(&target_dir);
            let env = crate::auth::env_for_clone(&url, account.as_ref(), &target);
            let path = git::clone(&url, &target, env, submodules).await?;
            if let (Some(acc), Some(parsed)) = (&account, parse_remote_url(&url)) {
                let root = open_repo(&path).await?.path;
                settings::set_repo_account(&root, &parsed.host, Some(&acc.public.id))?;
                apply_identity(&path, &acc.public.id).await?;
            }
            to_json(open_repo(&path).await?)
        }
        "openExternal" => {
            let url = a.str(0)?;
            let l = url.to_lowercase();
            if (l.starts_with("http://") || l.starts_with("https://")) && !e2e() {
                app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())?;
            }
            Ok(Value::Null)
        }
        "showInFolder" => {
            if !e2e() {
                app.opener().reveal_item_in_dir(a.str(0)?).map_err(|e| e.to_string())?;
            }
            Ok(Value::Null)
        }
        "joinPath" => {
            let parts: Vec<String> = args.iter().map(|v| v.as_str().unwrap_or("").to_string()).collect();
            let first = parts.first().cloned().unwrap_or_default();
            if let Some(w) = parse_wsl_path(&first) {
                let rest: Vec<String> = parts[1..].iter().map(|x| x.replace('\\', "/")).collect();
                let mut all = vec![w.linux.as_str()];
                all.extend(rest.iter().map(String::as_str));
                return to_json(to_unc(&w.distro, &posix_join(&all)));
            }
            let mut p = std::path::PathBuf::new();
            for part in &parts {
                p.push(part);
            }
            to_json(p.to_string_lossy())
        }
        "platform" => Ok(json!(crate::node_platform())),

        // ------------------------------------------------ WSL2
        "wslDistros" => to_json(wsl_distros().await),
        "wslHome" => to_json(wsl_home(&a.str(0)?).await?),

        // ------------------------------------------------ tabs, workspaces & dashboard
        "savedTabs" => to_json(settings::tabs()),
        "saveTabs" => to_json(settings::set_tabs(a.req(0)?)?),
        "workspaces" => to_json(settings::workspaces()),
        "saveWorkspace" => {
            #[derive(serde::Deserialize)]
            struct W {
                id: Option<String>,
                name: String,
                repos: Vec<String>,
            }
            let w: W = a.req(0)?;
            to_json(settings::save_workspace(w.id, &w.name, w.repos)?)
        }
        "deleteWorkspace" => to_json(settings::delete_workspace(&a.str(0)?)?),
        "repoSummary" => Ok(repo_summary(&a.str(0)?).await),

        // ------------------------------------------------ reading
        "avatars" => {
            if !settings::prefs().author_photos {
                return Ok(json!({}));
            }
            to_json(crate::avatars::avatars(a.strings(0)?).await)
        }

        // ------------------------------------------------ working tree (recorded for undo)
        "discard" => {
            let (repo, paths, untracked) = (a.str(0)?, a.strings(1)?, a.strings(2)?);
            let n = paths.len() + untracked.len();
            let label = if n == 1 {
                format!("Discard {}", paths.iter().chain(&untracked).next().cloned().unwrap_or_default())
            } else {
                format!("Discard {n} files")
            };
            let opts = RecordOpts { discard: Some(DiscardArgs { paths: paths.clone(), untracked: untracked.clone() }), ..Default::default() };
            rec(&repo, label, Kind::Discard, opts, || git::discard(&repo, &paths, &untracked)).await
        }
        "resolveDelete" => {
            let (repo, path) = (a.str(0)?, a.str(1)?);
            rec(&repo, format!("Delete {path}"), Kind::Discard, RecordOpts::default(), || git::resolve_delete(&repo, &path)).await
        }
        "openInEditor" => {
            let line = args.get(2).and_then(Value::as_u64);
            open_in_editor(app, &a.str(0)?, &a.str(1)?, line)?;
            Ok(Value::Null)
        }
        "commit" => {
            let (repo, message, amend) = (a.str(0)?, a.str(1)?, a.bool(2));
            let label = if amend { "Amend last commit".to_string() } else { format!("Commit \"{}\"", short(&message)) };
            rec(&repo, label, Kind::Commit, RecordOpts::default(), || git::commit(&repo, &message, amend)).await
        }

        // ------------------------------------------------ app & updates
        "updateState" => to_json(crate::updater::current()),
        "checkForUpdates" => to_json(crate::updater::check(app).await),
        "installUpdate" => {
            crate::updater::install(app)?;
            Ok(Value::Null)
        }
        "reportProblem" => {
            report_problem(app)?;
            Ok(Value::Null)
        }
        "appInfo" => Ok(json!({
            "version": app.package_info().version.to_string(),
            "runtime": format!("Tauri {}", tauri::VERSION),
            "platform": crate::node_platform(),
            "arch": node_arch(),
            "repoUrl": REPO_URL,
        })),

        // ------------------------------------------------ branches & history (recorded for undo)
        "checkout" => {
            let (repo, r) = (a.str(0)?, a.str(1)?);
            rec(&repo, format!("Check out {}", short_ref(&r)), Kind::Switch, RecordOpts::default(), || {
                git::checkout(&repo, &r, auto_stash())
            })
            .await
        }
        "checkoutRemoteBranch" => {
            let (repo, rb, local) = (a.str(0)?, a.str(1)?, a.str(2)?);
            rec(&repo, format!("Check out {local}"), Kind::Switch, RecordOpts::default(), || {
                git::checkout_remote_branch(&repo, &rb, &local, auto_stash())
            })
            .await
        }
        "createBranch" => {
            let (repo, name, start, co) = (a.str(0)?, a.str(1)?, a.str(2)?, a.bool(3));
            rec(&repo, format!("Create branch {name}"), Kind::Branch, RecordOpts::default(), || {
                git::create_branch(&repo, &name, &start, co)
            })
            .await
        }
        "deleteBranch" => {
            let (repo, name, force) = (a.str(0)?, a.str(1)?, a.bool(2));
            rec(&repo, format!("Delete branch {name}"), Kind::Branch, RecordOpts::default(), || git::delete_branch(&repo, &name, force)).await
        }
        "renameBranch" => {
            let (repo, old, new) = (a.str(0)?, a.str(1)?, a.str(2)?);
            rec(&repo, format!("Rename {old} → {new}"), Kind::Branch, RecordOpts::default(), || git::rename_branch(&repo, &old, &new)).await
        }
        "merge" => {
            let (repo, r, noff) = (a.str(0)?, a.str(1)?, a.bool(2));
            rec(&repo, format!("Merge {r}"), Kind::History, RecordOpts::default(), || git::merge(&repo, &r, noff, auto_stash())).await
        }
        "rebase" => {
            let (repo, onto) = (a.str(0)?, a.str(1)?);
            rec(&repo, format!("Rebase onto {onto}"), Kind::History, RecordOpts::default(), || git::rebase(&repo, &onto, auto_stash())).await
        }
        "mergeInto" => {
            let (repo, source, target, noff) = (a.str(0)?, a.str(1)?, a.str(2)?, a.bool(3));
            rec(&repo, format!("Merge {source} into {target}"), Kind::History, RecordOpts::default(), || {
                git::merge_into(&repo, &source, &target, noff, auto_stash())
            })
            .await
        }
        "rebaseBranch" => {
            let (repo, branch, onto) = (a.str(0)?, a.str(1)?, a.str(2)?);
            rec(&repo, format!("Rebase {branch} onto {onto}"), Kind::History, RecordOpts::default(), || {
                git::rebase_branch(&repo, &branch, &onto, auto_stash())
            })
            .await
        }
        "cherryPick" | "revert" => {
            let (repo, hashes) = (a.str(0)?, a.strings(1)?);
            let verb = if method == "cherryPick" { "Cherry-pick" } else { "Revert" };
            let label = match hashes.as_slice() {
                [one] => format!("{verb} {}", &one[..one.len().min(7)]),
                many => format!("{verb} {} commits", many.len()),
            };
            rec(&repo, label, Kind::History, RecordOpts::default(), || async {
                if method == "cherryPick" {
                    git::cherry_pick(&repo, &hashes).await
                } else {
                    git::revert(&repo, &hashes).await
                }
            })
            .await
        }
        "reset" => {
            let (repo, r, mode) = (a.str(0)?, a.str(1)?, a.str(2)?);
            let mv = match mode.as_str() {
                "soft" => Move::Soft,
                "mixed" => Move::Mixed,
                _ => Move::Keep,
            };
            let opts = RecordOpts { mv: Some(mv), hard_reset: mode == "hard", ..Default::default() };
            rec(&repo, format!("Reset ({mode}) to {}", short_ref(&r)), Kind::Reset, opts, || git::reset(&repo, &r, &mode)).await
        }
        "moveBranch" => {
            let (repo, branch, r) = (a.str(0)?, a.str(1)?, a.str(2)?);
            let label = format!("Move {branch} to {}", &r[..r.len().min(7)]);
            rec(&repo, label, Kind::Branch, RecordOpts::default(), || git::move_branch(&repo, &branch, &r)).await
        }
        "continueOperation" => {
            let repo = a.str(0)?;
            rec(&repo, "Continue merge / rebase".into(), Kind::History, RecordOpts::default(), || git::continue_operation(&repo)).await
        }
        "undo" => to_json(history::undo(&a.str(0)?, auto_stash()).await?),
        "redo" => to_json(history::redo(&a.str(0)?, auto_stash()).await?),
        "undoState" => to_json(history::state(&a.str(0)?).await),

        // ------------------------------------------------ remotes
        "pull" => {
            let (repo, remote, branch, rebase) = (a.str(0)?, a.str(1)?, a.str(2)?, a.bool(3));
            rec(&repo, format!("Pull {remote}/{branch}"), Kind::History, RecordOpts::default(), || {
                git::pull(&repo, &remote, &branch, rebase, auto_stash())
            })
            .await
        }

        // ------------------------------------------------ worktrees
        "addWorktree" => {
            let repo = a.str(0)?;
            let created = git::add_worktree(&repo, &a.str(1)?, &a.req(2)?).await?;
            // a new worktree uses the same accounts as the repo it came from
            for (host, id) in settings::repo_account_map(&repo) {
                settings::set_repo_account(&created, &host, Some(&id))?;
            }
            to_json(open_repo(&created).await?)
        }

        // ------------------------------------------------ accounts & preferences
        "accounts" => to_json(settings::accounts()),
        "saveAccount" => to_json(settings::save_account(a.req(0)?)?),
        "removeAccount" => to_json(settings::remove_account(&a.str(0)?)?),
        "repoAccounts" => repo_accounts(&a.str(0)?).await,
        "setRepoAccount" => {
            let (repo, host, id) = (a.str(0)?, a.str(1)?, a.opt_str(2));
            settings::set_repo_account(&repo, &host, id.as_deref())?;
            if let Some(id) = id.filter(|i| i != SYSTEM) {
                apply_identity(&repo, &id).await?;
            }
            Ok(Value::Null)
        }
        "prefs" => to_json(settings::prefs()),
        "setPrefs" => {
            let patch: Map<String, Value> = a.de(0)?;
            to_json(settings::set_prefs(patch)?)
        }

        // ------------------------------------------------ hosting providers
        "remoteProviders" => to_json(providers::remote_providers(&a.str(0)?).await?),
        "listPullRequests" => to_json(providers::list_pull_requests(&a.str(0)?, &a.str(1)?).await?),
        "createPullRequest" => to_json(providers::create_pull_request(&a.str(0)?, &a.str(1)?, a.req(2)?).await?),
        "mergePullRequest" => {
            let pr: PullRequest = a.req(2)?;
            to_json(providers::merge_pull_request(&a.str(0)?, &a.str(1)?, &pr, &a.str(3)?, a.bool(4)).await?)
        }
        "defaultBranch" => to_json(providers::default_branch(&a.str(0)?, &a.str(1)?).await),
        "checkoutPullRequest" => {
            let (repo, remote) = (a.str(0)?, a.str(1)?);
            let pr: PullRequest = a.req(2)?;
            rec(&repo, format!("Check out PR #{}", pr.number), Kind::Switch, RecordOpts::default(), || {
                providers::checkout_pull_request(&repo, &remote, &pr)
            })
            .await
        }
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
