//! Undo / redo for local git operations, like GitKraken (port of src/main/history.ts).
//!
//! Every recorded action stores a snapshot of HEAD and all local branches before and after
//! it. Undo moves things back to the "before" snapshot, redo to the "after" one:
//!  - new branches are created, removed ones deleted, moved ones re-pointed
//!  - HEAD is switched back with the user's auto-stash mode
//!  - the current branch is moved with `reset --soft` for commits (your changes come back
//!    staged) and `reset --keep` otherwise (never overwrites local edits)
//!  - discarded files are copied aside first and written back on undo
//!  - a hard reset saves your uncommitted work with `git stash create` first

use crate::git::{self, AutoStash, Opts, Result};
use crate::paths::{fs_path, posix_dirname, repo_join, safe_rel};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Snap {
    /// branch name, None when detached
    pub head: Option<String>,
    pub sha: Option<String>,
    pub branches: BTreeMap<String, String>,
}

#[derive(Clone, Debug)]
struct FileBackup {
    path: String,
    /// None when the file did not exist
    data: Option<Vec<u8>>,
}

#[derive(Deserialize, Serialize, Clone, Debug, Default)]
pub struct DiscardArgs {
    pub paths: Vec<String>,
    pub untracked: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Move {
    Soft,
    Mixed,
    Keep,
}

impl Move {
    fn flag(self) -> &'static str {
        match self {
            Move::Soft => "--soft",
            Move::Mixed => "--mixed",
            Move::Keep => "--keep",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Commit,
    Switch,
    Branch,
    History,
    Reset,
    Discard,
}

impl Kind {
    pub fn parse(s: &str) -> Option<Kind> {
        Some(match s {
            "commit" => Kind::Commit,
            "switch" => Kind::Switch,
            "branch" => Kind::Branch,
            "history" => Kind::History,
            "reset" => Kind::Reset,
            "discard" => Kind::Discard,
            _ => return None,
        })
    }
}

#[derive(Clone, Debug)]
struct Entry {
    #[allow(dead_code)]
    id: u64,
    label: String,
    kind: Kind,
    /// how the current branch is moved back: soft (commit, soft reset), mixed (mixed reset), keep (everything else)
    mv: Move,
    before: Snap,
    after: Snap,
    files: Option<Vec<FileBackup>>,
    discard: Option<DiscardArgs>,
    /// for a hard reset: uncommitted work saved with `git stash create`
    stash: Option<String>,
}

#[derive(Default)]
struct Stack {
    undo: Vec<Entry>,
    redo: Vec<Entry>,
}

static STACKS: LazyLock<Mutex<HashMap<String, Stack>>> = LazyLock::new(Default::default);
static NEXT_ID: AtomicU64 = AtomicU64::new(1);
const LIMIT: usize = 50;

fn with_stack<T>(repo: &str, f: impl FnOnce(&mut Stack) -> T) -> T {
    let mut all = STACKS.lock().unwrap_or_else(|e| e.into_inner());
    f(all.entry(repo.to_string()).or_default())
}

pub async fn snap(repo: &str) -> Result<Snap> {
    let ok01 = || Opts { ok_codes: &[0, 1], ..Default::default() };
    let (head, sha, refs) = tokio::try_join!(
        git::run_opts(repo, &["symbolic-ref", "-q", "--short", "HEAD"], ok01()),
        git::run_opts(repo, &["rev-parse", "-q", "--verify", "HEAD"], ok01()),
        git::run(repo, &["for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads"])
    )?;
    let opt = |s: String| Some(s.trim().to_string()).filter(|t| !t.is_empty());
    let mut branches = BTreeMap::new();
    for line in refs.lines() {
        let mut it = line.trim().split(' ');
        if let (Some(name), Some(id)) = (it.next(), it.next()) {
            if !name.is_empty() && !id.is_empty() {
                branches.insert(name.to_string(), id.to_string());
            }
        }
    }
    Ok(Snap { head: opt(head), sha: opt(sha), branches })
}

fn read_backup(repo: &str, paths: &[String]) -> Vec<FileBackup> {
    paths
        .iter()
        .map(|p| FileBackup { path: p.clone(), data: std::fs::read(fs_path(&repo_join(repo, p))).ok() })
        .collect()
}

fn write_backup(repo: &str, files: &[FileBackup]) -> Result<()> {
    for f in files {
        let Ok(norm) = safe_rel(&f.path) else { continue };
        let full = fs_path(&repo_join(repo, &norm));
        match &f.data {
            None => {
                let _ = std::fs::remove_file(&full);
            }
            Some(bytes) => {
                std::fs::create_dir_all(fs_path(&repo_join(repo, &posix_dirname(&norm)))).map_err(|e| e.to_string())?;
                std::fs::write(&full, bytes).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

/// Options for `begin` / `record`.
#[derive(Default, Clone)]
pub struct RecordOpts {
    pub discard: Option<DiscardArgs>,
    pub hard_reset: bool,
    pub mv: Option<Move>,
}

/// State taken before an action runs; hand it to `finish` afterwards.
pub struct Pending {
    repo: String,
    before: Snap,
    files: Option<Vec<FileBackup>>,
    stash: Option<String>,
    opts: RecordOpts,
}

pub async fn begin(repo: &str, opts: RecordOpts) -> Result<Pending> {
    let before = snap(repo).await?;
    let files = opts.discard.as_ref().map(|d| {
        let all: Vec<String> = d.paths.iter().chain(&d.untracked).cloned().collect();
        read_backup(repo, &all)
    });
    let stash = if opts.hard_reset {
        let out = git::run_opts(repo, &["stash", "create"], Opts { ok_codes: &[0, 1], ..Default::default() }).await?;
        Some(out.trim().to_string()).filter(|s| !s.is_empty())
    } else {
        None
    };
    Ok(Pending { repo: repo.to_string(), before, files, stash, opts })
}

/// Record the action begun with `begin`. Nothing is recorded when refs and HEAD end up
/// unchanged (e.g. a merge that stopped on conflicts: Abort is the way back there).
pub async fn finish(p: Pending, label: &str, kind: Kind) -> Result<()> {
    let after = snap(&p.repo).await?;
    let mv = p.opts.mv.unwrap_or(if kind == Kind::Commit { Move::Soft } else { Move::Keep });
    if p.opts.discard.is_none() && p.before == after {
        return Ok(());
    }
    let e = Entry {
        id: NEXT_ID.fetch_add(1, Ordering::Relaxed),
        label: label.to_string(),
        kind,
        mv,
        before: p.before,
        after,
        files: p.files,
        discard: p.opts.discard,
        stash: p.stash,
    };
    with_stack(&p.repo, |s| {
        s.undo.push(e);
        if s.undo.len() > LIMIT {
            s.undo.remove(0);
        }
        s.redo.clear();
    });
    Ok(())
}

/// Run `f` and remember what it changed so it can be undone.
pub async fn record<T, F, Fut>(repo: &str, label: &str, kind: Kind, opts: RecordOpts, f: F) -> Result<T>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = Result<T>>,
{
    let p = begin(repo, opts).await?;
    let result = f().await?;
    finish(p, label, kind).await?;
    Ok(result)
}

/// Move HEAD and branches from the current state to `to`.
async fn restore(repo: &str, to: &Snap, mv: Move, mode: AutoStash) -> Result<()> {
    if git::current_operation(repo).await?.is_some() {
        return Err("A merge, rebase or cherry-pick is in progress. Continue or abort it first.".into());
    }
    let cur = snap(repo).await?;

    // 1. branches that should exist again
    for (name, sha) in &to.branches {
        if !cur.branches.contains_key(name) {
            git::run(repo, &["branch", name, sha]).await?;
        }
    }
    // 2. switch HEAD back if it moved to another branch / commit
    if to.head != cur.head || (to.head.is_none() && to.sha != cur.sha) {
        if let Some(target) = to.head.as_ref().or(to.sha.as_ref()) {
            let m = if mode == AutoStash::Off { AutoStash::Carry } else { mode };
            git::checkout(repo, target, m).await?;
        }
    }
    // 3. every other branch: delete or re-point
    let names: BTreeSet<&String> = cur.branches.keys().chain(to.branches.keys()).collect();
    for name in names {
        if Some(name) == to.head.as_ref() {
            continue;
        }
        let want = to.branches.get(name);
        let now = snap(repo).await?.branches.get(name).cloned();
        match (want, now) {
            (None, Some(_)) => {
                git::run(repo, &["branch", "-D", name]).await?;
            }
            (Some(w), now) if now.as_ref() != Some(w) => {
                git::run(repo, &["branch", "-f", name, w]).await?;
            }
            _ => {}
        }
    }
    // 4. move the current branch itself
    if let Some(head) = &to.head {
        if let Some(want) = to.branches.get(head) {
            if snap(repo).await?.sha.as_ref() != Some(want) {
                git::run(repo, &["reset", mv.flag(), want]).await?;
            }
        }
    }
    Ok(())
}

/// Commits that `from` has and the remote-tracking branches already contain
/// (so undoing would need a force push).
async fn pushed_between(repo: &str, from: &Snap, to: &Snap) -> bool {
    let tips: BTreeSet<&String> = from.branches.iter().filter(|(n, sha)| to.branches.get(*n) != Some(sha)).map(|(_, s)| s).collect();
    for sha in tips {
        let out = git::run_opts(repo, &["branch", "-r", "--contains", sha], Opts { ok_codes: &[0, 1, 129], ..Default::default() })
            .await
            .unwrap_or_default();
        if !out.trim().is_empty() {
            return true;
        }
    }
    false
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UndoState {
    pub undo: Option<String>,
    pub redo: Option<String>,
    /// undoing would rewrite commits that are already on a remote
    pub undo_pushed: bool,
}

pub async fn state(repo: &str) -> UndoState {
    let (u, r) = with_stack(repo, |s| (s.undo.last().cloned(), s.redo.last().map(|e| e.label.clone())));
    let undo_pushed = match &u {
        Some(e) => pushed_between(repo, &e.after, &e.before).await,
        None => false,
    };
    UndoState { undo: u.map(|e| e.label), redo: r, undo_pushed }
}

pub async fn undo(repo: &str, mode: AutoStash) -> Result<String> {
    let Some(e) = with_stack(repo, |s| s.undo.pop()) else { return Ok("Nothing to undo".into()) };
    let res: Result<()> = async {
        if e.kind == Kind::Discard {
            if let Some(files) = &e.files {
                write_backup(repo, files)?;
            }
        } else {
            restore(repo, &e.before, e.mv, mode).await?;
            if let Some(stash) = &e.stash {
                git::run(repo, &["stash", "apply", stash]).await?;
            }
        }
        Ok(())
    }
    .await;
    let label = e.label.clone();
    match res {
        Ok(()) => {
            with_stack(repo, |s| s.redo.push(e));
            Ok(format!("Undid: {label}"))
        }
        Err(err) => {
            with_stack(repo, |s| s.undo.push(e));
            Err(err)
        }
    }
}

pub async fn redo(repo: &str, mode: AutoStash) -> Result<String> {
    let Some(e) = with_stack(repo, |s| s.redo.pop()) else { return Ok("Nothing to redo".into()) };
    let res: Result<()> = async {
        match (&e.kind, &e.discard) {
            (Kind::Discard, Some(d)) => git::discard(repo, &d.paths, &d.untracked).await,
            _ => {
                if e.stash.is_some() {
                    git::run(repo, &["reset", "--hard"]).await?;
                }
                restore(repo, &e.after, e.mv, mode).await
            }
        }
    }
    .await;
    let label = e.label.clone();
    match res {
        Ok(()) => {
            with_stack(repo, |s| s.undo.push(e));
            Ok(format!("Redid: {label}"))
        }
        Err(err) => {
            with_stack(repo, |s| s.redo.push(e));
            Err(err)
        }
    }
}

/// Forget history for a repo (tests, or when a repo is closed).
#[allow(dead_code)]
pub fn clear(repo: &str) {
    STACKS.lock().unwrap_or_else(|e| e.into_inner()).remove(repo);
}
