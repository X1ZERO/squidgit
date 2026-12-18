//! Thin wrapper around the git CLI. Every call is spawned
//! without a shell, so branch names, paths and messages are passed as plain arguments.

use crate::paths::{
    fs_path, native, parent_dir, parse_wsl_path, posix_normalize, repo_join, safe_rel, to_unc,
};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::process::Stdio;
use std::sync::{LazyLock, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

pub type Result<T> = std::result::Result<T, String>;
pub type Env = HashMap<String, String>;

const FS: char = '\x1f'; // field separator
const RS: char = '\x1e'; // record separator
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

// ---------------------------------------------------------------- types (src/shared/types.ts)

#[derive(Serialize, Clone, Debug, Default)]
pub struct Commit {
    pub hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub date: i64,
    pub refs: Vec<String>,
    pub subject: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub status: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
}

#[derive(Serialize, Debug)]
pub struct CommitDetails {
    pub commit: Commit,
    pub body: String,
    pub committer: String,
    pub files: Vec<ChangedFile>,
}

#[derive(Serialize, Clone, Copy, Debug, Default)]
pub struct SubmoduleChange {
    pub commit: bool,
    pub modified: bool,
    pub untracked: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    pub index: String,
    pub worktree: String,
    pub staged: bool,
    pub unstaged: bool,
    pub untracked: bool,
    pub conflicted: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub submodule: Option<SubmoduleChange>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct RepoStatus {
    pub branch: Option<String>,
    pub head: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub files: Vec<FileChange>,
    pub operation: Option<&'static str>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Remote {
    pub name: String,
    pub fetch_url: String,
    pub push_url: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    pub name: String,
    pub short_name: String,
    pub remote: Option<String>,
    pub current: bool,
    pub hash: String,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub subject: String,
    pub worktree_path: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Stash {
    pub index: u32,
    #[serde(rename = "ref")]
    pub reference: String,
    pub hash: String,
    pub message: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct Tag {
    pub name: String,
    pub hash: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Worktree {
    pub path: String,
    pub head: String,
    pub branch: Option<String>,
    pub main: bool,
    pub current: bool,
    pub locked: bool,
    pub prunable: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FileHistoryEntry {
    pub commit: Commit,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    pub status: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    pub line: u32,
    pub text: String,
    pub hash: String,
    pub author: String,
    pub date: i64,
    pub summary: String,
    pub group_start: bool,
}

#[derive(Serialize, Debug)]
pub struct WorkingFile {
    pub text: Option<String>,
    pub size: u64,
    pub binary: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFile {
    pub path: String,
    pub text: Option<String>,
    pub binary: bool,
    pub missing: bool,
    pub operation: Option<&'static str>,
    pub has_base: bool,
    pub has_ours: bool,
    pub has_theirs: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct Submodule {
    pub name: String,
    pub path: String,
    pub url: String,
    pub branch: Option<String>,
    pub recorded: Option<String>,
    pub current: Option<String>,
    pub describe: Option<String>,
    pub state: &'static str,
    pub modified: bool,
    pub untracked: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct SubmoduleCommit {
    pub hash: String,
    pub subject: String,
    pub author: String,
    pub date: i64,
}

#[derive(Serialize, Debug)]
pub struct SubmoduleDiff {
    pub path: String,
    pub from: Option<String>,
    pub to: Option<String>,
    pub added: Vec<SubmoduleCommit>,
    pub removed: Vec<SubmoduleCommit>,
    pub unknown: bool,
    pub modified: bool,
    pub untracked: bool,
    pub initialized: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct GitProgress {
    pub phase: String,
    pub percent: Option<u32>,
    pub command: String,
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct DiffRequest {
    pub path: String,
    pub old_path: Option<String>,
    #[serde(default)]
    pub staged: bool,
    pub commit: Option<String>,
    #[serde(default)]
    pub untracked: bool,
}

#[derive(Deserialize, Debug, Default)]
pub struct SubmoduleDiffRequest {
    pub path: String,
    #[serde(default)]
    pub staged: bool,
    pub commit: Option<String>,
}

#[derive(Deserialize, Serialize, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum AutoStash {
    #[default]
    Off,
    Carry,
    Keep,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PushOpts {
    pub force: bool,
    pub set_upstream: bool,
    pub remote_branch: Option<String>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeOpts {
    pub branch: String,
    pub new_branch: bool,
    #[serde(default)]
    pub start_point: String,
}

// ---------------------------------------------------------------- hooks set by the app

type ProgressSink = Box<dyn Fn(&str, Option<GitProgress>) + Send + Sync>;
static PROGRESS_SINK: OnceLock<ProgressSink> = OnceLock::new();

/// Where git's progress lines (fetch/pull/push/clone) are reported; set once by the app.
pub fn set_progress_sink(f: impl Fn(&str, Option<GitProgress>) + Send + Sync + 'static) {
    let _ = PROGRESS_SINK.set(Box::new(f));
}

fn report(key: &str, p: Option<GitProgress>) {
    if let Some(f) = PROGRESS_SINK.get() {
        f(key, p)
    }
}

pub type AuthFuture = Pin<Box<dyn Future<Output = Result<Env>> + Send>>;
type AuthResolver = Box<dyn Fn(String, Option<String>) -> AuthFuture + Send + Sync>;
static AUTH: OnceLock<AuthResolver> = OnceLock::new();

/// Supplies credentials for commands that talk to a remote. Tests leave it unset
/// and use the system's credentials.
pub fn set_auth_resolver(f: impl Fn(String, Option<String>) -> AuthFuture + Send + Sync + 'static) {
    let _ = AUTH.set(Box::new(f));
}

// ---------------------------------------------------------------- running git

#[derive(Default)]
pub struct Opts<'a> {
    pub input: Option<&'a str>,
    /// exit codes treated as success (empty = [0])
    pub ok_codes: &'a [i32],
    /// extra environment (credentials for network commands)
    pub env: Env,
    /// report git's progress lines (fetch/pull/push/clone) under this key
    pub progress_key: Option<String>,
}

pub struct Output {
    pub stdout: String,
    pub stderr: String,
    #[allow(dead_code)]
    pub code: i32,
}

static PROGRESS_LINE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?:remote:\s*)?([A-Za-z][A-Za-z ]*?):\s+(\d{1,3})%").unwrap());

const PROGRESS_CMDS: [&str; 4] = ["fetch", "pull", "push", "clone"];

/// Drop git's progress lines so error messages and output stay readable.
fn strip_progress(text: &str) -> String {
    text.split('\n')
        .map(|l| l.trim_end_matches('\r').rsplit('\r').next().unwrap_or(""))
        .filter(|l| !PROGRESS_LINE.is_match(l.trim()))
        .collect::<Vec<_>>()
        .join("\n")
}

fn wsl_exe() -> String {
    std::env::var("SQUIDGIT_WSL_EXE").unwrap_or_else(|_| "wsl.exe".into())
}

/// WSLENV value forwarding `keys` (merged with any existing WSLENV).
pub fn wsl_env(existing: Option<&str>, keys: &[&str]) -> String {
    let mut items: Vec<String> = existing.unwrap_or("").split(':').filter(|s| !s.is_empty()).map(String::from).collect();
    let names: HashSet<String> = items.iter().map(|i| i.split('/').next().unwrap_or("").to_string()).collect();
    for k in keys {
        if !names.contains(*k) {
            items.push(k.to_string());
        }
    }
    items.join(":")
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

pub fn hide_window(cmd: &mut Command) {
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    #[cfg(not(windows))]
    let _ = cmd;
}

pub async fn run(repo: &str, args: &[&str]) -> Result<String> {
    Ok(run_full(repo, args, Opts::default()).await?.stdout)
}

pub async fn run_opts(repo: &str, args: &[&str], opts: Opts<'_>) -> Result<String> {
    Ok(run_full(repo, args, opts).await?.stdout)
}

/// Run git in `repo`. Repos inside WSL2 are driven by the distro's own git through
/// `wsl.exe --exec git`, which is far faster than Windows git over the 9P share.
pub async fn run_full(repo: &str, args: &[&str], opts: Opts<'_>) -> Result<Output> {
    let ok: &[i32] = if opts.ok_codes.is_empty() { &[0] } else { opts.ok_codes };
    let command = args.first().copied().unwrap_or("").to_string();
    let progress = opts.progress_key.is_some() && PROGRESS_CMDS.contains(&command.as_str());
    let mut args: Vec<&str> = args.to_vec();
    if progress && !args.contains(&"--progress") {
        args.insert(1, "--progress");
    }
    let mut git_args = vec!["-c", "core.quotepath=false", "-c", "color.ui=false"];
    git_args.extend(&args);

    let mut git_env: Vec<(String, String)> = [
        ("GIT_TERMINAL_PROMPT", "0"),
        ("GIT_EDITOR", ":"),
        ("GIT_MERGE_AUTOEDIT", "no"),
        ("LC_ALL", "C"),
        ("LANG", "C"),
    ]
    .iter()
    .map(|(k, v)| (k.to_string(), v.to_string()))
    .collect();
    for (k, v) in &opts.env {
        git_env.retain(|(x, _)| x != k);
        git_env.push((k.clone(), v.clone()));
    }

    let wsl = parse_wsl_path(repo);
    let mut cmd = match &wsl {
        Some(w) => {
            let mut c = Command::new(wsl_exe());
            c.args(["-d", &w.distro, "--cd", &w.linux, "--exec", "git"]).args(&git_args);
            // WSLENV lists the variables Windows forwards into the distro
            let keys: Vec<&str> = git_env.iter().map(|(k, _)| k.as_str()).collect();
            c.env("WSLENV", wsl_env(std::env::var("WSLENV").ok().as_deref(), &keys));
            c
        }
        None => {
            let mut c = Command::new("git");
            c.args(&git_args).current_dir(repo);
            c
        }
    };
    cmd.envs(git_env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    hide_window(&mut cmd);

    let key = opts.progress_key.clone().unwrap_or_default();
    if progress {
        report(&key, Some(GitProgress { phase: "Connecting".into(), percent: None, command: command.clone() }));
    }
    let mut child = cmd.spawn().map_err(|e| {
        if progress {
            report(&key, None);
        }
        match &wsl {
            Some(w) => format!("Could not start WSL ({e}). Is WSL installed and is the \"{}\" distro available?", w.distro),
            None => format!("Could not run git: {e}. Is git installed and on PATH?"),
        }
    })?;

    let mut stdin = child.stdin.take().expect("piped stdin");
    let input = opts.input.map(|s| s.as_bytes().to_vec());
    let writer = tokio::spawn(async move {
        if let Some(bytes) = input {
            let _ = stdin.write_all(&bytes).await;
        }
        drop(stdin);
    });
    let mut stdout = child.stdout.take().expect("piped stdout");
    let reader = tokio::spawn(async move {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf).await;
        buf
    });

    let mut stderr = child.stderr.take().expect("piped stderr");
    let mut err_buf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 4096];
    let (mut tail, mut last_sent, mut last_key) = (String::new(), 0u128, String::new());
    loop {
        let n = stderr.read(&mut chunk).await.unwrap_or(0);
        if n == 0 {
            break;
        }
        err_buf.extend_from_slice(&chunk[..n]);
        if !progress {
            continue;
        }
        tail.push_str(&String::from_utf8_lossy(&chunk[..n]));
        if tail.len() > 400 {
            let mut cut = tail.len() - 400;
            while !tail.is_char_boundary(cut) {
                cut += 1;
            }
            tail.drain(..cut);
        }
        let segs: Vec<&str> = tail.split(['\r', '\n']).map(str::trim).filter(|s| !s.is_empty()).collect();
        for s in segs.iter().rev() {
            let Some(m) = PROGRESS_LINE.captures(s) else { continue };
            let now = now_ms();
            let k = format!("{}{}", &m[1], &m[2]);
            if k != last_key && (now - last_sent > 120 || &m[2] == "100") {
                last_sent = now;
                last_key = k;
                let pct: u32 = m[2].parse().unwrap_or(0);
                report(&key, Some(GitProgress { phase: m[1].to_string(), percent: Some(pct.min(100)), command: command.clone() }));
            }
            break;
        }
    }
    let _ = writer.await;
    let out = reader.await.unwrap_or_default();
    let status = child.wait().await.map_err(|e| format!("git {command} failed: {e}"))?;
    if progress {
        report(&key, None);
    }

    let stdout = String::from_utf8_lossy(&out).into_owned();
    let raw_err = String::from_utf8_lossy(&err_buf).into_owned();
    let stderr = if progress { strip_progress(&raw_err).trim().to_string() } else { raw_err };
    let code = status.code();
    match code {
        Some(c) if ok.contains(&c) => Ok(Output { stdout, stderr, code: c }),
        _ => {
            let mut msg = if !stderr.trim().is_empty() { stderr.trim() } else { stdout.trim() }.to_string();
            if msg.is_empty() {
                msg = format!("git {command} failed with code {}", code.map_or("null".into(), |c| c.to_string()));
            }
            if let Some(w) = &wsl {
                static MISSING: LazyLock<Regex> =
                    LazyLock::new(|| Regex::new(r"execvpe\(git\) failed|git: not found|No such file or directory").unwrap());
                if MISSING.is_match(&stderr) && stdout.is_empty() {
                    msg = format!("git is not installed in WSL distro \"{}\". Install it there: sudo apt install git", w.distro);
                }
            }
            Err(msg)
        }
    }
}

/// Run a command that contacts `remote` (None = all remotes) with the repo's account credentials.
async fn net(repo: &str, args: &[&str], remote: Option<&str>, mut opts: Opts<'_>) -> Result<Output> {
    let mut env = match AUTH.get() {
        Some(f) => f(repo.to_string(), remote.map(String::from)).await?,
        None => Env::new(),
    };
    env.extend(std::mem::take(&mut opts.env));
    opts.env = env;
    if opts.progress_key.is_none() {
        opts.progress_key = Some(repo.to_string());
    }
    run_full(repo, args, opts).await
}

/// Run with many paths without exceeding command line limits (Windows ~32k).
async fn run_chunked(repo: &str, args: &[&str], paths: &[String]) -> Result<()> {
    for chunk in paths.chunks(100) {
        let mut a: Vec<&str> = args.to_vec();
        a.push("--");
        a.extend(chunk.iter().map(String::as_str));
        run(repo, &a).await?;
    }
    Ok(())
}

// ---------------------------------------------------------------- paths

/// A path printed by git (e.g. /home/mez/app) → the path Squidgit uses.
pub fn from_git(repo: &str, p: &str) -> String {
    match parse_wsl_path(repo) {
        Some(w) if p.starts_with('/') => to_unc(&w.distro, p),
        Some(_) => p.to_string(),
        None => native(p),
    }
}

/// A path Squidgit has → the path to give git as an argument.
pub fn to_git(repo: &str, p: &str) -> String {
    if parse_wsl_path(repo).is_none() {
        return p.to_string();
    }
    parse_wsl_path(p).map_or_else(|| p.replace('\\', "/"), |w| w.linux)
}

// ---------------------------------------------------------------- repository

pub async fn repo_root(path: &str) -> Result<String> {
    let out = run(path, &["rev-parse", "--show-toplevel"]).await?;
    Ok(from_git(path, out.trim()))
}

pub async fn init(path: &str) -> Result<()> {
    run(path, &["init"]).await.map(|_| ())
}

/// Clone into `target`, creating parent folders. `target` must not exist or be empty.
pub async fn clone(url: &str, target: &str, env: Env, submodules: bool) -> Result<String> {
    let t = fs_path(target);
    if t.exists() {
        let mut rd = std::fs::read_dir(&t).map_err(|e| e.to_string())?;
        if rd.next().is_some() {
            return Err(format!("Folder is not empty: {target}"));
        }
    }
    let parent = parent_dir(target);
    std::fs::create_dir_all(fs_path(&parent)).map_err(|e| e.to_string())?;
    let dest = to_git(&parent, target);
    let mut args = vec!["clone", "--progress"];
    if submodules {
        args.push("--recurse-submodules");
    }
    args.extend([url, dest.as_str()]);
    run_full(&parent, &args, Opts { env, progress_key: Some(target.to_string()), ..Default::default() }).await?;
    Ok(target.to_string())
}

pub async fn has_head(repo: &str) -> bool {
    run(repo, &["rev-parse", "--verify", "-q", "HEAD"]).await.is_ok()
}

pub async fn git_dir(repo: &str) -> Result<String> {
    let d = run(repo, &["rev-parse", "--git-dir"]).await?.trim().to_string();
    if parse_wsl_path(repo).is_some() {
        return Ok(if d.starts_with('/') { from_git(repo, &d) } else { repo_join(repo, &d) });
    }
    Ok(if std::path::Path::new(&d).is_absolute() { native(&d) } else { repo_join(repo, &d) })
}

pub async fn current_operation(repo: &str) -> Result<Option<&'static str>> {
    let d = git_dir(repo).await?;
    let has = |f: &str| fs_path(&repo_join(&d, f)).exists();
    Ok(if has("rebase-merge") || has("rebase-apply") {
        Some("rebase")
    } else if has("MERGE_HEAD") {
        Some("merge")
    } else if has("CHERRY_PICK_HEAD") {
        Some("cherry-pick")
    } else if has("REVERT_HEAD") {
        Some("revert")
    } else {
        None
    })
}

// ---------------------------------------------------------------- reading

fn log_format() -> String {
    ["%H", "%P", "%an", "%ae", "%at", "%D", "%s"].join(&FS.to_string())
}

fn parse_commit(rec: &str) -> Commit {
    let f: Vec<&str> = rec.split(FS).collect();
    let get = |i: usize| f.get(i).copied().unwrap_or("");
    Commit {
        hash: get(0).into(),
        parents: if get(1).is_empty() { vec![] } else { get(1).split(' ').map(String::from).collect() },
        author: get(2).into(),
        email: get(3).into(),
        date: get(4).parse().unwrap_or(0),
        refs: get(5).split(", ").filter(|s| !s.is_empty()).map(String::from).collect(),
        subject: get(6).into(),
    }
}

fn parse_commits(out: &str) -> Vec<Commit> {
    out.split(RS)
        .map(|r| r.strip_prefix('\n').unwrap_or(r))
        .filter(|r| !r.is_empty())
        .map(parse_commit)
        .collect()
}

pub async fn log(repo: &str, limit: u32) -> Result<Vec<Commit>> {
    let head = has_head(repo).await;
    if !head {
        // a fresh repo may still have remote branches after a fetch
        let refs = run(repo, &["for-each-ref", "--count=1", "refs/"]).await?;
        if refs.trim().is_empty() {
            return Ok(vec![]);
        }
    }
    let n = format!("-n{limit}");
    let fmt = format!("--format={}{RS}", log_format());
    let mut args = vec!["log", "--branches", "--remotes", "--tags"];
    if head {
        args.push("HEAD");
    }
    args.extend(["--date-order", &n, &fmt]);
    Ok(parse_commits(&run(repo, &args).await?))
}

fn parse_name_status(out: &str) -> Vec<ChangedFile> {
    let parts: Vec<&str> = out.split('\0').filter(|p| !p.is_empty()).collect();
    let mut files = Vec::new();
    let mut i = 0;
    while i < parts.len() {
        let status = parts[i];
        i += 1;
        let first = status.chars().next().map(String::from).unwrap_or_default();
        if status.starts_with('R') || status.starts_with('C') {
            let old = parts.get(i).copied().unwrap_or("").to_string();
            let path = parts.get(i + 1).copied().unwrap_or("").to_string();
            i += 2;
            files.push(ChangedFile { status: first, path, old_path: Some(old) });
        } else {
            let path = parts.get(i).copied().unwrap_or("").to_string();
            i += 1;
            files.push(ChangedFile { status: first, path, old_path: None });
        }
    }
    files
}

pub async fn commit_details(repo: &str, hash: &str) -> Result<CommitDetails> {
    let fmt = ["%H", "%P", "%an", "%ae", "%at", "%D", "%s", "%cn", "%b"].join(&FS.to_string());
    let out = run(repo, &["show", "-s", &format!("--format={fmt}"), hash]).await?;
    let fields: Vec<&str> = out.split(FS).collect();
    let commit = parse_commit(&fields[..fields.len().min(7)].join(&FS.to_string()));
    let committer = fields.get(7).copied().unwrap_or("").to_string();
    let body = fields.get(8).copied().unwrap_or("").trim().to_string();
    let base = commit.parents.first().cloned().unwrap_or_else(|| EMPTY_TREE.into());
    let files = parse_name_status(&run(repo, &["diff", "-M", "--name-status", "-z", &base, hash]).await?);
    Ok(CommitDetails { commit, body, committer, files })
}

pub async fn diff(repo: &str, req: &DiffRequest) -> Result<String> {
    let mut paths = vec![req.path.as_str()];
    if let Some(old) = req.old_path.as_deref().filter(|o| *o != req.path) {
        paths.insert(0, old);
    }
    let common = ["--no-ext-diff", "--no-color", "-M"];
    if let Some(commit) = &req.commit {
        let parents = run(repo, &["rev-list", "--parents", "-n1", commit]).await?;
        let base = parents.trim().split(' ').nth(1).unwrap_or(EMPTY_TREE).to_string();
        let mut a = vec!["diff"];
        a.extend(common);
        a.extend([base.as_str(), commit.as_str(), "--"]);
        a.extend(&paths);
        return run(repo, &a).await;
    }
    if req.untracked {
        return untracked_diff(repo, &req.path);
    }
    let mut a = vec!["diff"];
    a.extend(common);
    if req.staged {
        a.push("--cached");
        if !has_head(repo).await {
            a.push(EMPTY_TREE);
        }
    }
    a.push("--");
    a.extend(&paths);
    run(repo, &a).await
}

fn untracked_diff(repo: &str, path: &str) -> Result<String> {
    let buf = std::fs::read(fs_path(&repo_join(repo, path))).map_err(|e| e.to_string())?;
    let header = [format!("diff --git a/{path} b/{path}"), "new file mode 100644".to_string()];
    if buf.contains(&0) {
        return Ok([header.join("\n"), format!("Binary files /dev/null and b/{path} differ"), String::new()].join("\n"));
    }
    let text = String::from_utf8_lossy(&buf);
    if text.is_empty() {
        return Ok(header.join("\n") + "\n");
    }
    let ends_nl = text.ends_with('\n');
    let body = if ends_nl { &text[..text.len() - 1] } else { &text[..] };
    let lines: Vec<&str> = body.split('\n').collect();
    let mut out: Vec<String> = header.to_vec();
    out.push("--- /dev/null".into());
    out.push(format!("+++ b/{path}"));
    out.push(format!("@@ -0,0 +1,{} @@", lines.len()));
    out.extend(lines.iter().map(|l| format!("+{l}")));
    if !ends_nl {
        out.push("\\ No newline at end of file".into());
    }
    Ok(out.join("\n") + "\n")
}

fn change(path: &str, index: &str, worktree: &str, untracked: bool, conflicted: bool) -> FileChange {
    FileChange {
        path: path.into(),
        old_path: None,
        index: index.into(),
        worktree: worktree.into(),
        untracked,
        conflicted,
        staged: !untracked && !conflicted && index != ".",
        unstaged: untracked || conflicted || worktree != ".",
        submodule: None,
    }
}

/// porcelain v2 <sub> field: "N..." for files, "S<c><m><u>" for submodules
fn with_sub(mut c: FileChange, sub: Option<&str>) -> FileChange {
    if let Some(s) = sub.filter(|s| s.starts_with('S')) {
        let b = s.as_bytes();
        c.submodule = Some(SubmoduleChange {
            commit: b.get(1) == Some(&b'C'),
            modified: b.get(2) == Some(&b'M'),
            untracked: b.get(3) == Some(&b'U'),
        });
    }
    c
}

fn xy(field: &str) -> (String, String) {
    let mut ch = field.chars();
    (ch.next().map(String::from).unwrap_or_default(), ch.next().map(String::from).unwrap_or_default())
}

pub async fn status(repo: &str) -> Result<RepoStatus> {
    let out = run(repo, &["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"]).await?;
    let parts: Vec<&str> = out.split('\0').collect();
    let mut st = RepoStatus { operation: current_operation(repo).await?, ..Default::default() };
    static AB: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\+(\d+) -(\d+)").unwrap());
    let mut i = 0;
    while i < parts.len() {
        let p = parts[i];
        i += 1;
        if p.is_empty() {
            continue;
        }
        if let Some(rest) = p.strip_prefix("# ") {
            let (key, val) = rest.split_once(' ').unwrap_or((rest, ""));
            match key {
                "branch.oid" => st.head = (val != "(initial)").then(|| val.to_string()),
                "branch.head" => st.branch = (val != "(detached)").then(|| val.to_string()),
                "branch.upstream" => st.upstream = Some(val.to_string()),
                "branch.ab" => {
                    if let Some(m) = AB.captures(val) {
                        st.ahead = m[1].parse().unwrap_or(0);
                        st.behind = m[2].parse().unwrap_or(0);
                    }
                }
                _ => {}
            }
            continue;
        }
        let f: Vec<&str> = p.split(' ').collect();
        match p.as_bytes()[0] {
            b'?' => st.files.push(change(&p[2..], "?", "?", true, false)),
            b'1' if f.len() > 8 => {
                let (x, y) = xy(f[1]);
                st.files.push(with_sub(change(&f[8..].join(" "), &x, &y, false, false), f.get(2).copied()));
            }
            b'2' if f.len() > 9 => {
                let (x, y) = xy(f[1]);
                let mut c = with_sub(change(&f[9..].join(" "), &x, &y, false, false), f.get(2).copied());
                c.old_path = parts.get(i).map(|s| s.to_string());
                i += 1;
                st.files.push(c);
            }
            b'u' if f.len() > 10 => {
                let (x, y) = xy(f[1]);
                st.files.push(change(&f[10..].join(" "), &x, &y, false, true));
            }
            _ => {}
        }
    }
    Ok(st)
}

pub async fn remotes(repo: &str) -> Result<Vec<Remote>> {
    static LINE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(\S+)\s+(.+?)\s+\((fetch|push)\)$").unwrap());
    let out = run(repo, &["remote", "-v"]).await?;
    let mut list: Vec<Remote> = Vec::new();
    for line in out.split('\n') {
        let Some(m) = LINE.captures(line.trim()) else { continue };
        let idx = match list.iter().position(|r| r.name == m[1]) {
            Some(i) => i,
            None => {
                list.push(Remote { name: m[1].into(), fetch_url: String::new(), push_url: String::new() });
                list.len() - 1
            }
        };
        if &m[3] == "fetch" {
            list[idx].fetch_url = m[2].into();
        } else {
            list[idx].push_url = m[2].into();
        }
    }
    Ok(list)
}

pub async fn branches(repo: &str) -> Result<Vec<Branch>> {
    let fmt = [
        "%(refname)",
        "%(objectname)",
        "%(HEAD)",
        "%(upstream:short)",
        "%(upstream:track,nobracket)",
        "%(worktreepath)",
        "%(contents:subject)",
    ]
    .join(&FS.to_string());
    let fmt_arg = format!("--format={fmt}");
    let ref_args = ["for-each-ref", fmt_arg.as_str(), "refs/heads", "refs/remotes"];
    let (out, rems) = tokio::try_join!(run(repo, &ref_args), remotes(repo))?;
    let mut remote_names: Vec<String> = rems.into_iter().map(|r| r.name).collect();
    remote_names.sort_by_key(|n| std::cmp::Reverse(n.len()));
    static AHEAD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"ahead (\d+)").unwrap());
    static BEHIND: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"behind (\d+)").unwrap());
    let mut list = Vec::new();
    for line in out.split('\n').filter(|l| !l.is_empty()) {
        let f: Vec<&str> = line.split(FS).collect();
        let get = |i: usize| f.get(i).copied().unwrap_or("");
        let (r, hash, head, upstream, track, wt, subject) = (get(0), get(1), get(2), get(3), get(4), get(5), get(6));
        if let Some(name) = r.strip_prefix("refs/heads/") {
            let num = |re: &Regex| re.captures(track).and_then(|m| m[1].parse().ok()).unwrap_or(0);
            list.push(Branch {
                name: name.into(),
                short_name: name.into(),
                remote: None,
                current: head == "*",
                hash: hash.into(),
                upstream: (!upstream.is_empty()).then(|| upstream.to_string()),
                ahead: num(&AHEAD),
                behind: num(&BEHIND),
                subject: subject.into(),
                worktree_path: (!wt.is_empty()).then(|| from_git(repo, wt)),
            });
        } else {
            let name = r.strip_prefix("refs/remotes/").unwrap_or(r);
            if name.ends_with("/HEAD") {
                continue;
            }
            let remote = remote_names
                .iter()
                .find(|rn| name.starts_with(&format!("{rn}/")))
                .cloned()
                .unwrap_or_else(|| name.split('/').next().unwrap_or("").to_string());
            list.push(Branch {
                name: name.into(),
                short_name: name.get(remote.len() + 1..).unwrap_or("").into(),
                remote: Some(remote),
                current: false,
                hash: hash.into(),
                upstream: None,
                ahead: 0,
                behind: 0,
                subject: subject.into(),
                worktree_path: None,
            });
        }
    }
    Ok(list)
}

pub async fn stashes(repo: &str) -> Result<Vec<Stash>> {
    static IDX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\{(\d+)\}").unwrap());
    let out = run(repo, &["stash", "list", &format!("--format=%gd{FS}%H{FS}%gs")]).await?;
    Ok(out
        .split('\n')
        .filter(|l| !l.is_empty())
        .map(|line| {
            let f: Vec<&str> = line.split(FS).collect();
            let get = |i: usize| f.get(i).copied().unwrap_or("").to_string();
            let reference = get(0);
            let index = IDX.captures(&reference).and_then(|m| m[1].parse().ok()).unwrap_or(0);
            Stash { index, hash: get(1), message: get(2), reference }
        })
        .collect())
}

pub async fn tags(repo: &str) -> Result<Vec<Tag>> {
    let fmt = format!("--format=%(refname:short){FS}%(objectname){FS}%(*objectname)");
    let out = run(repo, &["for-each-ref", "--sort=-creatordate", &fmt, "refs/tags"]).await?;
    Ok(out
        .split('\n')
        .filter(|l| !l.is_empty())
        .map(|line| {
            let f: Vec<&str> = line.split(FS).collect();
            let peeled = f.get(2).copied().unwrap_or("");
            let hash = if peeled.is_empty() { f.get(1).copied().unwrap_or("") } else { peeled };
            Tag { name: f[0].into(), hash: hash.into() }
        })
        .collect())
}

pub async fn last_commit_message(repo: &str) -> Result<String> {
    if !has_head(repo).await {
        return Ok(String::new());
    }
    Ok(run(repo, &["log", "-1", "--format=%B"]).await?.trim().to_string())
}

// ---------------------------------------------------------------- working tree

pub async fn stage(repo: &str, paths: &[String]) -> Result<()> {
    if paths.is_empty() {
        return Ok(());
    }
    run_chunked(repo, &["add", "-A"], paths).await
}

pub async fn unstage(repo: &str, paths: &[String]) -> Result<()> {
    if paths.is_empty() {
        return Ok(());
    }
    if has_head(repo).await {
        run_chunked(repo, &["reset", "-q", "HEAD"], paths).await
    } else {
        run_chunked(repo, &["rm", "--cached", "-r", "-q"], paths).await
    }
}

pub async fn discard(repo: &str, paths: &[String], untracked: &[String]) -> Result<()> {
    // submodules: discarding means "go back to the commit the parent records", never deleting files
    let subs: HashSet<String> = submodules(repo).await.unwrap_or_default().into_iter().map(|s| s.path).collect();
    let sub_paths: Vec<&str> = paths.iter().filter(|p| subs.contains(*p)).map(String::as_str).collect();
    let file_paths: Vec<String> = paths.iter().filter(|p| !subs.contains(*p)).cloned().collect();
    if !sub_paths.is_empty() {
        let mut a = vec!["submodule", "update", "--init", "--"];
        a.extend(&sub_paths);
        net(repo, &a, None, Opts::default()).await?;
    }
    if !file_paths.is_empty() {
        run_chunked(repo, &["checkout"], &file_paths).await?;
    }
    for p in untracked.iter().filter(|p| !subs.contains(*p)) {
        let norm = safe_rel(p).map_err(|_| format!("Refusing to delete outside repo: {p}"))?;
        let target = fs_path(&repo_join(repo, &norm));
        let res = match std::fs::symlink_metadata(&target) {
            Ok(m) if m.is_dir() => std::fs::remove_dir_all(&target),
            Ok(_) => std::fs::remove_file(&target),
            Err(_) => Ok(()),
        };
        res.map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub async fn resolve_conflict(repo: &str, path: &str, side: &str) -> Result<()> {
    let flag = if side == "ours" { "--ours" } else { "--theirs" };
    run(repo, &["checkout", flag, "--", path]).await?;
    run(repo, &["add", "--", path]).await.map(|_| ())
}

pub async fn apply_patch(repo: &str, patch: &str, cached: bool, reverse: bool) -> Result<()> {
    let mut a = vec!["apply", "--recount", "--whitespace=nowarn"];
    if cached {
        a.push("--cached");
    }
    if reverse {
        a.push("-R");
    }
    a.push("-");
    run_opts(repo, &a, Opts { input: Some(patch), ..Default::default() }).await.map(|_| ())
}

pub async fn commit(repo: &str, message: &str, amend: bool) -> Result<()> {
    if message.trim().is_empty() {
        return Err("Commit message is empty".into());
    }
    let mut a = vec!["commit", "-F", "-"];
    if amend {
        a.push("--amend");
    }
    run_opts(repo, &a, Opts { input: Some(message), ..Default::default() }).await.map(|_| ())
}

// ---------------------------------------------------------------- branches & history

fn autostash_tag(branch: &str) -> String {
    format!("[squidgit:{branch}]")
}

fn short_head(st: &RepoStatus) -> String {
    st.branch
        .clone()
        .or_else(|| st.head.as_ref().map(|h| h.chars().take(7).collect()))
        .unwrap_or_else(|| "HEAD".into())
}

/// Switch branches the way GitKraken does when there are local changes:
///  - carry: stash, switch, re-apply the stash on the new branch
///  - keep:  stash and leave the changes "parked" on the old branch; when you come
///           back to that branch later the parked changes are re-applied automatically
///  - off:   plain git checkout (git refuses if changes would be overwritten)
pub async fn switch_with_autostash<F, Fut>(repo: &str, mode: AutoStash, do_switch: F) -> Result<String>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = Result<String>>,
{
    let before = status(repo).await?;
    let from = short_head(&before);
    let dirty = before.files.iter().any(|f| !f.untracked);
    let mut notes: Vec<String> = Vec::new();

    let mut stashed = false;
    if mode != AutoStash::Off && dirty {
        run(repo, &["stash", "push", "-m", &format!("Auto-stash {}", autostash_tag(&from))]).await?;
        stashed = true;
    }
    if let Err(e) = do_switch().await {
        if stashed {
            let _ = run(repo, &["stash", "pop"]).await;
        }
        return Err(e);
    }

    let to = short_head(&status(repo).await?);
    if stashed && mode == AutoStash::Carry {
        match run(repo, &["stash", "pop"]).await {
            Ok(_) => notes.push("Your uncommitted changes came with you.".into()),
            Err(_) => notes.push("Your changes conflicted with this branch. They are in the working tree with conflict markers and still saved in the stash list.".into()),
        }
    } else if stashed && mode == AutoStash::Keep {
        notes.push(format!("Your changes were parked on {from}. They come back when you switch to {from} again."));
    }

    // "keep" mode: re-apply changes previously parked on the branch we arrived at
    if mode == AutoStash::Keep {
        let tag = autostash_tag(&to);
        let parked = stashes(repo).await?.into_iter().find(|s| s.message.ends_with(&tag));
        let clean = !status(repo).await?.files.iter().any(|f| !f.untracked);
        if let (Some(p), true) = (parked, clean) {
            match run(repo, &["stash", "pop", &format!("stash@{{{}}}", p.index)]).await {
                Ok(_) => notes.push(format!("Restored the changes you parked on {to}.")),
                Err(_) => notes.push(format!("Could not restore parked changes on {to} cleanly; they remain in the stash list.")),
            }
        }
    }
    let mut msg = vec![format!("Switched to {to}.")];
    msg.extend(notes);
    Ok(msg.join(" "))
}

pub async fn checkout(repo: &str, reference: &str, mode: AutoStash) -> Result<String> {
    let args = ["checkout", reference, "--"];
    switch_with_autostash(repo, mode, || run(repo, &args)).await
}

pub async fn checkout_remote_branch(repo: &str, remote_branch: &str, local: &str, mode: AutoStash) -> Result<String> {
    let exists = run_opts(
        repo,
        &["rev-parse", "--verify", "-q", &format!("refs/heads/{local}")],
        Opts { ok_codes: &[0, 1], ..Default::default() },
    )
    .await?;
    let exists = !exists.trim().is_empty();
    switch_with_autostash(repo, mode, || async move {
        if exists {
            run(repo, &["checkout", local, "--"]).await
        } else {
            run(repo, &["checkout", "-b", local, "--track", remote_branch]).await
        }
    })
    .await
}

pub async fn create_branch(repo: &str, name: &str, start: &str, do_checkout: bool) -> Result<()> {
    run(repo, &["check-ref-format", "--branch", name]).await?;
    // git carries local changes into a brand-new branch by itself; no stash needed
    if do_checkout {
        run(repo, &["checkout", "-b", name, start]).await?;
    } else {
        run(repo, &["branch", name, start]).await?;
    }
    Ok(())
}

pub async fn delete_branch(repo: &str, name: &str, force: bool) -> Result<()> {
    run(repo, &["branch", if force { "-D" } else { "-d" }, name]).await.map(|_| ())
}

pub async fn delete_remote_branch(repo: &str, remote: &str, branch: &str) -> Result<String> {
    output_of(repo, &["push", remote, "--delete", branch], Some(remote)).await
}

pub async fn rename_branch(repo: &str, old: &str, new: &str) -> Result<()> {
    run(repo, &["branch", "-m", old, new]).await.map(|_| ())
}

pub async fn set_upstream(repo: &str, branch: &str, upstream: &str) -> Result<()> {
    run(repo, &["branch", &format!("--set-upstream-to={upstream}"), branch]).await.map(|_| ())
}

/// Move a branch that is not checked out to point at `ref` (GitKraken "reset branch to here").
pub async fn move_branch(repo: &str, branch: &str, reference: &str) -> Result<()> {
    run(repo, &["branch", "-f", branch, reference]).await.map(|_| ())
}

/// Run an operation that may stop on conflicts. Conflicts are not an error.
/// `remote`: Some(..) runs it as a network command with that remote's credentials.
async fn may_conflict(repo: &str, args: &[&str], remote: Option<Option<&str>>) -> Result<String> {
    let r = match remote {
        Some(rem) => net(repo, args, rem, Opts::default()).await,
        None => run_full(repo, args, Opts::default()).await,
    };
    match r {
        Ok(o) => {
            let t = format!("{}{}", o.stdout, o.stderr).trim().to_string();
            Ok(if t.is_empty() { "Done".into() } else { t })
        }
        Err(e) => match current_operation(repo).await {
            Ok(Some(op)) => {
                Ok(format!("Stopped with conflicts during {op}. Resolve them, stage the files, then Continue (or Abort)."))
            }
            _ => Err(e),
        },
    }
}

fn autostash_flag(mode: AutoStash) -> Option<&'static str> {
    (mode != AutoStash::Off).then_some("--autostash")
}

pub async fn merge(repo: &str, reference: &str, no_ff: bool, mode: AutoStash) -> Result<String> {
    let mut a = vec!["merge"];
    a.extend(autostash_flag(mode));
    if no_ff {
        a.push("--no-ff");
    }
    // name both sides, as GitKraken does; git leaves out "into main" for main and master.
    // On a conflict git keeps this message for the commit that finishes the merge.
    let target = current_branch(repo).await?;
    let msg = if target.is_empty() { None } else { Some(merge_message(repo, reference, &target).await) };
    if let Some(m) = &msg {
        a.extend(["-m", m.as_str()]);
    }
    a.extend(["--no-edit", reference]);
    may_conflict(repo, &a, None).await
}

/// "Merge branch 'feature' into main", in git's wording for each kind of ref.
async fn merge_message(repo: &str, reference: &str, target: &str) -> String {
    let mut kind = "commit";
    for (prefix, name) in [("refs/heads/", "branch"), ("refs/remotes/", "remote-tracking branch"), ("refs/tags/", "tag")] {
        if ref_exists(repo, &format!("{prefix}{reference}")).await {
            kind = name;
            break;
        }
    }
    format!("Merge {kind} '{reference}' into {target}")
}

async fn ref_exists(repo: &str, full: &str) -> bool {
    run(repo, &["show-ref", "--verify", "--quiet", full]).await.is_ok()
}

pub async fn rebase(repo: &str, onto: &str, mode: AutoStash) -> Result<String> {
    let mut a = vec!["rebase"];
    a.extend(autostash_flag(mode));
    a.push(onto);
    may_conflict(repo, &a, None).await
}

async fn current_branch(repo: &str) -> Result<String> {
    let out = run_opts(repo, &["symbolic-ref", "-q", "--short", "HEAD"], Opts { ok_codes: &[0, 1], ..Default::default() }).await?;
    Ok(out.trim().to_string())
}

/// Drag-and-drop "merge source into target": switches to target first when needed.
pub async fn merge_into(repo: &str, source: &str, target: &str, no_ff: bool, mode: AutoStash) -> Result<String> {
    if current_branch(repo).await? != target {
        checkout(repo, target, mode).await?;
    }
    merge(repo, source, no_ff, mode).await
}

/// Drag-and-drop "rebase branch onto target": switches to branch first when needed.
pub async fn rebase_branch(repo: &str, branch: &str, onto: &str, mode: AutoStash) -> Result<String> {
    if current_branch(repo).await? != branch {
        checkout(repo, branch, mode).await?;
    }
    rebase(repo, onto, mode).await
}

async fn parent_count(repo: &str, hash: &str) -> Result<usize> {
    Ok(run(repo, &["rev-list", "--parents", "-n1", hash]).await?.trim().split(' ').count() - 1)
}

async fn pick_like(repo: &str, cmd: &[&str], hashes: &[String], what: &str) -> Result<String> {
    let mut merges = Vec::new();
    for h in hashes {
        merges.push(parent_count(repo, h).await?);
    }
    if merges.iter().any(|n| *n > 1) && hashes.len() > 1 {
        return Err(format!("{what} merge commits one at a time."));
    }
    let mut a: Vec<&str> = cmd.to_vec();
    if merges.first().is_some_and(|n| *n > 1) {
        a.extend(["-m", "1"]);
    }
    a.extend(hashes.iter().map(String::as_str));
    may_conflict(repo, &a, None).await
}

/// Cherry-pick one or more commits, in the order given. Merge commits use their first parent.
pub async fn cherry_pick(repo: &str, hashes: &[String]) -> Result<String> {
    pick_like(repo, &["cherry-pick"], hashes, "Cherry-pick").await
}

/// Revert one or more commits (newest first is the natural order).
pub async fn revert(repo: &str, hashes: &[String]) -> Result<String> {
    pick_like(repo, &["revert", "--no-edit"], hashes, "Revert").await
}

pub async fn reset(repo: &str, reference: &str, mode: &str) -> Result<String> {
    if !matches!(mode, "soft" | "mixed" | "hard" | "keep") {
        return Err(format!("Unknown reset mode: {mode}"));
    }
    run(repo, &["reset", &format!("--{mode}"), reference]).await?;
    let head = run(repo, &["log", "-1", "--format=%h %s"]).await?;
    Ok(format!("Reset ({mode}) to {}", head.trim()))
}

pub async fn continue_operation(repo: &str) -> Result<String> {
    match current_operation(repo).await? {
        Some("merge") => may_conflict(repo, &["commit", "--no-edit"], None).await,
        Some("rebase") => may_conflict(repo, &["rebase", "--continue"], None).await,
        Some("cherry-pick") => may_conflict(repo, &["cherry-pick", "--continue"], None).await,
        Some("revert") => may_conflict(repo, &["revert", "--continue"], None).await,
        _ => Ok("Nothing to continue".into()),
    }
}

pub async fn abort_operation(repo: &str) -> Result<()> {
    if let Some(op) = current_operation(repo).await? {
        run(repo, &[op, "--abort"]).await?;
    }
    Ok(())
}

// ---------------------------------------------------------------- remotes

async fn output_of(repo: &str, args: &[&str], remote: Option<&str>) -> Result<String> {
    let r = net(repo, args, remote, Opts::default()).await?;
    let t = format!("{}\n{}", r.stdout, r.stderr).trim().to_string();
    Ok(if t.is_empty() { "Done".into() } else { t })
}

pub async fn fetch(repo: &str, remote: Option<&str>, prune: bool) -> Result<String> {
    let mut a = vec!["fetch"];
    if prune {
        a.push("--prune");
    }
    a.push(remote.unwrap_or("--all"));
    output_of(repo, &a, remote).await
}

pub async fn pull(repo: &str, remote: &str, branch: &str, rebase: bool, mode: AutoStash) -> Result<String> {
    let mut a = vec!["pull", if rebase { "--rebase" } else { "--no-rebase" }];
    a.extend(autostash_flag(mode));
    a.extend([remote, branch]);
    may_conflict(repo, &a, Some(Some(remote))).await
}

pub async fn push(repo: &str, remote: &str, branch: &str, opts: &PushOpts) -> Result<String> {
    let mut a = vec!["push"];
    if opts.force {
        a.push("--force-with-lease");
    }
    if opts.set_upstream {
        a.push("-u");
    }
    let target = opts.remote_branch.as_deref().filter(|s| !s.is_empty()).unwrap_or(branch);
    let spec = format!("refs/heads/{branch}:refs/heads/{target}");
    a.extend([remote, spec.as_str()]);
    output_of(repo, &a, Some(remote)).await
}

pub async fn add_remote(repo: &str, name: &str, url: &str) -> Result<()> {
    run(repo, &["remote", "add", name, url]).await.map(|_| ())
}
pub async fn remove_remote(repo: &str, name: &str) -> Result<()> {
    run(repo, &["remote", "remove", name]).await.map(|_| ())
}
pub async fn rename_remote(repo: &str, a: &str, b: &str) -> Result<()> {
    run(repo, &["remote", "rename", a, b]).await.map(|_| ())
}
pub async fn set_remote_url(repo: &str, name: &str, url: &str) -> Result<()> {
    run(repo, &["remote", "set-url", name, url]).await.map(|_| ())
}

// ---------------------------------------------------------------- stash & tags

pub async fn stash_save(repo: &str, message: &str, include_untracked: bool) -> Result<()> {
    let mut a = vec!["stash", "push"];
    if include_untracked {
        a.push("-u");
    }
    let m = message.trim();
    if !m.is_empty() {
        a.extend(["-m", m]);
    }
    run(repo, &a).await.map(|_| ())
}

pub async fn stash_apply(repo: &str, index: u32, pop: bool) -> Result<()> {
    run(repo, &["stash", if pop { "pop" } else { "apply" }, &format!("stash@{{{index}}}")]).await.map(|_| ())
}

pub async fn stash_drop(repo: &str, index: u32) -> Result<()> {
    run(repo, &["stash", "drop", &format!("stash@{{{index}}}")]).await.map(|_| ())
}

pub async fn create_tag(repo: &str, name: &str, reference: &str, message: &str) -> Result<()> {
    if message.trim().is_empty() {
        run(repo, &["tag", name, reference]).await?;
    } else {
        run(repo, &["tag", "-a", name, "-m", message, reference]).await?;
    }
    Ok(())
}

pub async fn delete_tag(repo: &str, name: &str) -> Result<()> {
    run(repo, &["tag", "-d", name]).await.map(|_| ())
}

pub async fn push_tag(repo: &str, remote: &str, name: &str) -> Result<String> {
    output_of(repo, &["push", remote, &format!("refs/tags/{name}")], Some(remote)).await
}

/// Fetch a PR/MR head into a local branch and check it out.
pub async fn fetch_and_checkout(repo: &str, remote: &str, src: &str, local: &str, mode: AutoStash) -> Result<String> {
    net(repo, &["fetch", remote, &format!("+{src}:refs/heads/{local}")], Some(remote), Opts::default()).await?;
    checkout(repo, local, mode).await
}

// ---------------------------------------------------------------- worktrees

pub async fn worktrees(repo: &str) -> Result<Vec<Worktree>> {
    let out = run(repo, &["worktree", "list", "--porcelain"]).await?;
    let here = repo_root(repo).await?;
    let mut list: Vec<Worktree> = Vec::new();
    for block in out.split("\n\n") {
        let lines: Vec<&str> = block.split('\n').filter(|l| !l.is_empty()).collect();
        if lines.is_empty() || lines.contains(&"bare") {
            continue;
        }
        let mut wt = Worktree { main: list.is_empty(), ..Default::default() };
        for l in &lines {
            if let Some(p) = l.strip_prefix("worktree ") {
                wt.path = from_git(repo, p);
            } else if let Some(h) = l.strip_prefix("HEAD ") {
                wt.head = h.into();
            } else if let Some(b) = l.strip_prefix("branch ") {
                wt.branch = Some(b.strip_prefix("refs/heads/").unwrap_or(b).into());
            } else if *l == "locked" || l.starts_with("locked ") {
                wt.locked = true;
            } else if *l == "prunable" || l.starts_with("prunable ") {
                wt.prunable = true;
            }
        }
        wt.current = wt.path == here;
        list.push(wt);
    }
    Ok(list)
}

/// Add a worktree. `branch` is either a new branch (created from `startPoint`), an existing
/// local branch, or a remote branch like "origin/feature" (a local tracking branch with the
/// short name is created).
pub async fn add_worktree(repo: &str, path: &str, opts: &WorktreeOpts) -> Result<String> {
    std::fs::create_dir_all(fs_path(&parent_dir(path))).map_err(|e| e.to_string())?;
    let target = to_git(repo, path);
    let ok01 = || Opts { ok_codes: &[0, 1], ..Default::default() };
    if opts.new_branch {
        run(repo, &["check-ref-format", "--branch", &opts.branch]).await?;
        let start = if opts.start_point.is_empty() { "HEAD" } else { &opts.start_point };
        run(repo, &["worktree", "add", "-b", &opts.branch, &target, start]).await?;
    } else {
        let local = run_opts(repo, &["rev-parse", "--verify", "-q", &format!("refs/heads/{}", opts.branch)], ok01()).await?;
        if !local.trim().is_empty() {
            run(repo, &["worktree", "add", &target, &opts.branch]).await?;
        } else {
            let remote =
                run_opts(repo, &["rev-parse", "--verify", "-q", &format!("refs/remotes/{}", opts.branch)], ok01()).await?;
            if remote.trim().is_empty() {
                return Err(format!("Branch not found: {}", opts.branch));
            }
            let short = opts.branch.split('/').skip(1).collect::<Vec<_>>().join("/");
            run(repo, &["worktree", "add", "--track", "-b", &short, &target, &opts.branch]).await?;
        }
    }
    Ok(from_git(repo, &target))
}

pub async fn remove_worktree(repo: &str, path: &str, force: bool) -> Result<()> {
    let t = to_git(repo, path);
    let mut a = vec!["worktree", "remove"];
    if force {
        a.extend(["--force", "--force"]);
    }
    a.push(&t);
    run(repo, &a).await.map(|_| ())
}

pub async fn lock_worktree(repo: &str, path: &str, lock: bool) -> Result<()> {
    run(repo, &["worktree", if lock { "lock" } else { "unlock" }, &to_git(repo, path)]).await.map(|_| ())
}

pub async fn prune_worktrees(repo: &str) -> Result<String> {
    let r = run_full(repo, &["worktree", "prune", "-v"], Opts::default()).await?;
    let t = format!("{}{}", r.stdout, r.stderr).trim().to_string();
    Ok(if t.is_empty() { "Nothing to prune".into() } else { t })
}

// ---------------------------------------------------------------- detective mode

/// Every commit that touched `path`, following renames.
pub async fn file_history(repo: &str, path: &str, limit: u32) -> Result<Vec<FileHistoryEntry>> {
    let n = format!("-n{limit}");
    let fmt = format!("--format={RS}{}", log_format());
    let out = run(repo, &["log", "--follow", "-M", &n, &fmt, "--name-status", "-z", "--", path]).await?;
    let mut entries = Vec::new();
    for rec in out.split(RS) {
        if rec.trim().is_empty() {
            continue;
        }
        // header ends at the first newline after the subject; name-status follows
        let (header, rest) = rec.split_once('\n').unwrap_or((rec, ""));
        let commit = parse_commit(header.trim_end_matches('\0'));
        let parts: Vec<&str> = rest.split('\0').filter(|p| !p.trim().is_empty()).collect();
        let (mut status, mut file_path, mut old_path) = ("M".to_string(), path.to_string(), None);
        if let Some(first) = parts.first() {
            status = first.trim().chars().next().map(String::from).unwrap_or_default();
            if (status == "R" || status == "C") && parts.len() >= 3 {
                old_path = Some(parts[1].to_string());
                file_path = parts[2].to_string();
            } else if let Some(p) = parts.get(1).filter(|p| !p.is_empty()) {
                file_path = p.to_string();
            }
        }
        entries.push(FileHistoryEntry { commit, path: file_path, old_path, status });
    }
    Ok(entries)
}

pub async fn blame(repo: &str, path: &str, rev: Option<&str>) -> Result<Vec<BlameLine>> {
    static HEAD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([0-9a-f]{40}) \d+ (\d+)").unwrap());
    let mut a = vec!["blame", "--porcelain", "-M", "-C"];
    a.extend(rev);
    a.extend(["--", path]);
    let out = run(repo, &a).await?;
    let rows: Vec<&str> = out.split('\n').collect();
    let mut meta: HashMap<String, (String, i64, String)> = HashMap::new();
    let mut lines = Vec::new();
    let (mut i, mut prev) = (0, String::new());
    while i < rows.len() {
        let Some(h) = HEAD.captures(rows[i]) else {
            i += 1;
            continue;
        };
        let hash = h[1].to_string();
        let line_no: u32 = h[2].parse().unwrap_or(0);
        let mut info = meta.get(&hash).cloned().unwrap_or_default();
        i += 1;
        while i < rows.len() && !rows[i].starts_with('\t') {
            let r = rows[i];
            if let Some(v) = r.strip_prefix("author-time ") {
                info.1 = v.parse().unwrap_or(0);
            } else if let Some(v) = r.strip_prefix("author ") {
                info.0 = v.into();
            } else if let Some(v) = r.strip_prefix("summary ") {
                info.2 = v.into();
            }
            i += 1;
        }
        meta.insert(hash.clone(), info.clone());
        let text = rows.get(i).map_or("", |r| r.strip_prefix('\t').unwrap_or(r)).to_string();
        i += 1;
        lines.push(BlameLine {
            line: line_no,
            text,
            group_start: hash != prev,
            hash: hash.clone(),
            author: info.0,
            date: info.1,
            summary: info.2,
        });
        prev = hash;
    }
    Ok(lines)
}

/// Every file in a commit's tree.
pub async fn list_tree(repo: &str, rev: &str) -> Result<Vec<String>> {
    let out = run(repo, &["ls-tree", "-r", "--name-only", "-z", rev]).await?;
    Ok(out.split('\0').filter(|s| !s.is_empty()).map(String::from).collect())
}

/// A file from the working copy, as text. Binary or very large files are reported instead of returned.
pub fn read_working_file(repo: &str, path: &str) -> Result<WorkingFile> {
    let norm = posix_normalize(&path.replace('\\', "/"));
    if norm.starts_with("../") || norm.starts_with('/') {
        return Err("Path is outside the repository".into());
    }
    let buf = std::fs::read(fs_path(&repo_join(repo, &norm))).map_err(|e| e.to_string())?;
    let size = buf.len() as u64;
    let binary = buf[..buf.len().min(8000)].contains(&0);
    if binary || buf.len() > 3_000_000 {
        return Ok(WorkingFile { text: None, size, binary });
    }
    Ok(WorkingFile { text: Some(String::from_utf8_lossy(&buf).into_owned()), size, binary: false })
}

/// Everything the merge editor needs for one conflicted file.
pub async fn conflict_file(repo: &str, path: &str) -> Result<ConflictFile> {
    let rel = safe_rel(path)?;
    let work = read_working_file(repo, &rel).unwrap_or(WorkingFile { text: None, size: 0, binary: false });
    let operation = current_operation(repo).await?;
    let stages = run(repo, &["ls-files", "-u", "-z", "--", &rel]).await.unwrap_or_default();
    let have: HashSet<&str> =
        stages.split('\0').filter(|l| !l.is_empty()).filter_map(|l| l.split_whitespace().nth(2)).collect();
    Ok(ConflictFile {
        missing: work.text.is_none() && !work.binary,
        path: rel,
        text: work.text,
        binary: work.binary,
        operation,
        has_base: have.contains("1"),
        has_ours: have.contains("2"),
        has_theirs: have.contains("3"),
    })
}

/// Write the resolved text and stage it.
pub async fn save_resolution(repo: &str, path: &str, text: &str, stage: bool) -> Result<()> {
    let rel = safe_rel(path)?;
    std::fs::write(fs_path(&repo_join(repo, &rel)), text).map_err(|e| e.to_string())?;
    if stage {
        run(repo, &["add", "--", &rel]).await?;
    }
    Ok(())
}

/// Put the conflict markers back (with the common base), throwing away edits to this file.
pub async fn restart_conflict(repo: &str, path: &str) -> Result<()> {
    run(repo, &["checkout", "--conflict=diff3", "--", &safe_rel(path)?]).await.map(|_| ())
}

/// Resolve by deleting the file (for modify/delete conflicts).
pub async fn resolve_delete(repo: &str, path: &str) -> Result<()> {
    run(repo, &["rm", "-q", "--", &safe_rel(path)?]).await.map(|_| ())
}

// ---------------------------------------------------------------- submodules

pub fn has_submodules(repo: &str) -> bool {
    fs_path(&repo_join(repo, ".gitmodules")).is_file()
}

/// Top-level submodules with their state. Nested ones are opened as their own repo.
pub async fn submodules(repo: &str) -> Result<Vec<Submodule>> {
    if !has_submodules(repo) {
        return Ok(vec![]);
    }
    static KEY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^submodule\.(.*)\.(path|url|branch)$").unwrap());
    static STAGED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^160000 ([0-9a-f]+) \d\t(.*)$").unwrap());
    static ST: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^([ +\-U])([0-9a-f]{7,64}) (.+?)(?: \((.*)\))?$").unwrap());

    let cfg = run_opts(
        repo,
        &["config", "-f", ".gitmodules", "-z", "--get-regexp", r"^submodule\..*\.(path|url|branch)$"],
        Opts { ok_codes: &[0, 1], ..Default::default() },
    )
    .await?;
    // keep .gitmodules order, like the Map in the TS version
    let mut by_name: Vec<(String, HashMap<String, String>)> = Vec::new();
    for entry in cfg.split('\0').filter(|e| !e.is_empty()) {
        let (key, value) = entry.split_once('\n').unwrap_or((entry, ""));
        let Some(m) = KEY.captures(key) else { continue };
        let name = m[1].to_string();
        let idx = match by_name.iter().position(|(n, _)| *n == name) {
            Some(i) => i,
            None => {
                by_name.push((name, HashMap::new()));
                by_name.len() - 1
            }
        };
        by_name[idx].1.insert(m[2].to_string(), value.to_string());
    }
    let sub_paths: Vec<&str> = by_name.iter().filter_map(|(_, r)| r.get("path").map(String::as_str)).collect();
    let mut ls = vec!["ls-files", "-s", "-z", "--"];
    ls.extend(&sub_paths);
    let (status_out, staged, porcelain) = tokio::join!(
        run_opts(repo, &["submodule", "status"], Opts { ok_codes: &[0, 1], ..Default::default() }),
        run(repo, &ls),
        status(repo)
    );
    let (status_out, staged) = (status_out.unwrap_or_default(), staged.unwrap_or_default());

    let recorded: HashMap<String, String> = staged
        .split('\0')
        .filter_map(|l| STAGED.captures(l).map(|m| (m[2].to_string(), m[1].to_string())))
        .collect();
    let st: HashMap<String, (String, String, Option<String>)> = status_out
        .split('\n')
        .filter_map(|l| {
            ST.captures(l).map(|m| (m[3].to_string(), (m[1].to_string(), m[2].to_string(), m.get(4).map(|x| x.as_str().to_string()))))
        })
        .collect();
    let changes: HashMap<String, SubmoduleChange> = porcelain
        .map(|p| p.files.into_iter().filter_map(|f| f.submodule.map(|s| (f.path, s))).collect())
        .unwrap_or_default();

    let mut out = Vec::new();
    for (name, r) in by_name {
        let Some(path) = r.get("path").cloned() else { continue };
        let s = st.get(&path);
        let ch = changes.get(&path);
        let state = match s.map(|x| x.0.as_str()) {
            None | Some("-") => "uninitialized",
            Some("U") => "conflict",
            Some("+") => "moved",
            _ => "ok",
        };
        out.push(Submodule {
            name,
            url: r.get("url").cloned().unwrap_or_default(),
            branch: r.get("branch").cloned(),
            recorded: recorded.get(&path).cloned(),
            current: s.filter(|x| x.0 != "-").map(|x| x.1.clone()),
            describe: s.and_then(|x| x.2.clone()),
            state,
            modified: ch.is_some_and(|c| c.modified),
            untracked: ch.is_some_and(|c| c.untracked),
            path,
        });
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Initialize and/or update submodules (all initialized ones when paths is empty).
pub async fn submodule_update(repo: &str, paths: &[String], init: bool) -> Result<()> {
    if !has_submodules(repo) {
        return Ok(());
    }
    let mut a = vec!["submodule", "update", "--recursive"];
    if init {
        a.push("--init");
    }
    a.push("--progress");
    if !paths.is_empty() {
        a.push("--");
        a.extend(paths.iter().map(String::as_str));
    }
    net(repo, &a, None, Opts { progress_key: Some(repo.into()), ..Default::default() }).await.map(|_| ())
}

/// After checkout/pull/etc: bring already-initialized submodules to the recorded commits.
pub async fn sync_submodules_after_change(repo: &str) -> Result<()> {
    if !has_submodules(repo) {
        return Ok(());
    }
    let stale: Vec<String> =
        submodules(repo).await?.into_iter().filter(|s| s.state == "moved" && !s.modified).map(|s| s.path).collect();
    if !stale.is_empty() {
        submodule_update(repo, &stale, false).await?;
    }
    Ok(())
}

async fn tree_entry(repo: &str, rev: &str, path: &str) -> Option<String> {
    static ENTRY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^160000 commit ([0-9a-f]+)\t").unwrap());
    let out = run_opts(repo, &["ls-tree", "-z", rev, "--", path], Opts { ok_codes: &[0, 128], ..Default::default() })
        .await
        .unwrap_or_default();
    ENTRY.captures(&out).map(|m| m[1].to_string())
}

/// What a submodule change means, as commits instead of a one-line text diff.
pub async fn submodule_diff(repo: &str, req: &SubmoduleDiffRequest) -> Result<SubmoduleDiff> {
    let path = req.path.as_str();
    let sub_dir = repo_join(repo, path);
    let (from, to);
    let (mut initialized, mut modified, mut untracked) = (true, false, false);
    if let Some(c) = &req.commit {
        let parents = run(repo, &["rev-list", "--parents", "-n1", c]).await?;
        from = match parents.trim().split(' ').nth(1) {
            Some(p) => tree_entry(repo, p, path).await,
            None => None,
        };
        to = tree_entry(repo, c, path).await;
    } else {
        let head = if has_head(repo).await { tree_entry(repo, "HEAD", path).await } else { None };
        static IDX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^160000 ([0-9a-f]+)").unwrap());
        let ls = run(repo, &["ls-files", "-s", "--", path]).await.unwrap_or_default();
        let idx = IDX.captures(&ls).map(|m| m[1].to_string());
        if req.staged {
            from = head;
            to = idx;
        } else {
            from = idx;
            to = match run(&sub_dir, &["rev-parse", "HEAD"]).await {
                Ok(s) => Some(s.trim().to_string()),
                Err(_) => {
                    initialized = false;
                    None
                }
            };
            let sub = status(repo).await?.files.into_iter().find(|f| f.path == path).and_then(|f| f.submodule);
            modified = sub.is_some_and(|s| s.modified);
            untracked = sub.is_some_and(|s| s.untracked);
        }
    }
    let mut result = SubmoduleDiff {
        path: path.into(),
        from: from.clone(),
        to: to.clone(),
        added: vec![],
        removed: vec![],
        unknown: false,
        modified,
        untracked,
        initialized,
    };
    let (Some(f), Some(t)) = (from, to) else { return Ok(result) };
    if f == t {
        return Ok(result);
    }
    let log = |range: String| {
        let sub_dir = sub_dir.clone();
        async move {
            let out = run(&sub_dir, &["log", "--format=%H%x1f%s%x1f%an%x1f%at", "-n", "200", &range]).await?;
            Ok::<_, String>(
                out.split('\n')
                    .filter(|l| !l.is_empty())
                    .map(|l| {
                        let p: Vec<&str> = l.split('\x1f').collect();
                        let get = |i: usize| p.get(i).copied().unwrap_or("").to_string();
                        SubmoduleCommit { hash: get(0), subject: get(1), author: get(2), date: get(3).parse::<i64>().unwrap_or(0) * 1000 }
                    })
                    .collect::<Vec<_>>(),
            )
        }
    };
    match tokio::try_join!(log(format!("{f}..{t}")), log(format!("{t}..{f}"))) {
        Ok((added, removed)) => {
            result.added = added;
            result.removed = removed;
        }
        Err(_) => result.unknown = true,
    }
    Ok(result)
}

/// Tracked files (for the global search).
pub async fn list_files(repo: &str) -> Result<Vec<String>> {
    let out = run(repo, &["ls-files", "-z"]).await?;
    Ok(out.split('\0').filter(|s| !s.is_empty()).take(50_000).map(String::from).collect())
}

pub async fn file_at(repo: &str, rev: &str, path: &str) -> Result<String> {
    run(repo, &["show", &format!("{rev}:{path}")]).await
}

/// "Pickaxe": commits where the number of occurrences of `text` changed (-S), or a regex matched a changed line (-G).
pub async fn search_changes(repo: &str, text: &str, regex: bool, path: Option<&str>, limit: u32) -> Result<Vec<Commit>> {
    if text.is_empty() {
        return Ok(vec![]);
    }
    let pick = format!("{}{text}", if regex { "-G" } else { "-S" });
    let n = format!("-n{limit}");
    let fmt = format!("--format={}{RS}", log_format());
    let mut a = vec!["log", "--branches", "--remotes", "--tags"];
    if has_head(repo).await {
        a.push("HEAD");
    }
    a.extend([pick.as_str(), n.as_str(), fmt.as_str()]);
    if let Some(p) = path {
        a.extend(["--", p]);
    }
    Ok(parse_commits(&run(repo, &a).await?))
}
