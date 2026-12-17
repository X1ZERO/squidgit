//! The functions of git.rs under their src/main/git.ts names, called with JSON positional
//! arguments. Used by the `api` command for methods that go straight to git, and by
//! examples/git_rpc.rs so the TypeScript tests in tests/ can run against the Rust code.

use crate::git::{self, AutoStash, Env};
use serde::de::DeserializeOwned;
use serde_json::Value;

type Result<T> = std::result::Result<T, String>;

static PENDING: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<u64, crate::history::Pending>>> =
    std::sync::LazyLock::new(Default::default);
static PENDING_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

pub struct Args<'a>(pub &'a [Value]);

impl Args<'_> {
    fn get(&self, i: usize) -> &Value {
        self.0.get(i).unwrap_or(&Value::Null)
    }
    pub fn str(&self, i: usize) -> Result<String> {
        self.get(i).as_str().map(String::from).ok_or_else(|| format!("argument {i} must be a string"))
    }
    pub fn opt_str(&self, i: usize) -> Option<String> {
        self.get(i).as_str().map(String::from)
    }
    pub fn bool(&self, i: usize) -> bool {
        self.get(i).as_bool().unwrap_or(false)
    }
    pub fn u32(&self, i: usize) -> Result<u32> {
        self.get(i).as_u64().map(|n| n as u32).ok_or_else(|| format!("argument {i} must be a number"))
    }
    pub fn strings(&self, i: usize) -> Result<Vec<String>> {
        match self.get(i) {
            Value::Null => Ok(vec![]),
            v => serde_json::from_value(v.clone()).map_err(|e| format!("argument {i}: {e}")),
        }
    }
    /// An optional argument; missing or null gives the type's default.
    pub fn de<T: DeserializeOwned + Default>(&self, i: usize) -> Result<T> {
        match self.get(i) {
            Value::Null => Ok(T::default()),
            v => serde_json::from_value(v.clone()).map_err(|e| format!("argument {i}: {e}")),
        }
    }
    pub fn req<T: DeserializeOwned>(&self, i: usize) -> Result<T> {
        serde_json::from_value(self.get(i).clone()).map_err(|e| format!("argument {i}: {e}"))
    }
    pub fn mode(&self, i: usize) -> Result<AutoStash> {
        self.de(i)
    }
}

pub fn to_json<T: serde::Serialize>(v: T) -> Result<Value> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

/// Call a git.ts function by name. None when the name is not one of them.
pub async fn call(name: &str, args: &[Value]) -> Option<Result<Value>> {
    let a = Args(args);
    macro_rules! j {
        ($body:expr) => {
            async { to_json($body) }.await
        };
    }
    let r: Result<Value> = match name {
        "run" => {
            #[derive(serde::Deserialize, Default)]
            #[serde(rename_all = "camelCase")]
            struct O {
                input: Option<String>,
                ok_codes: Option<Vec<i32>>,
                env: Option<Env>,
            }
            async {
                let (repo, args, o): (String, Vec<String>, O) = (a.str(0)?, a.strings(1)?, a.de(2)?);
                let codes = o.ok_codes.unwrap_or_default();
                let opts = git::Opts { input: o.input.as_deref(), ok_codes: &codes, env: o.env.unwrap_or_default(), ..Default::default() };
                let args: Vec<&str> = args.iter().map(String::as_str).collect();
                to_json(git::run_opts(&repo, &args, opts).await?)
            }
            .await
        }
        "repoRoot" => j!(git::repo_root(&a.str(0)?).await?),
        "init" => j!(git::init(&a.str(0)?).await?),
        "clone" => {
            #[derive(serde::Deserialize, Default)]
            struct O {
                submodules: Option<bool>,
            }
            async {
                let o: O = a.de(3)?;
                to_json(git::clone(&a.str(0)?, &a.str(1)?, a.de(2)?, o.submodules != Some(false)).await?)
            }
            .await
        }
        "repoNameFromUrl" => to_json(repo_name_from_url(&a.str(0).unwrap_or_default())),
        "wslEnv" => {
            let keys = a.strings(1).unwrap_or_default();
            let keys: Vec<&str> = keys.iter().map(String::as_str).collect();
            to_json(git::wsl_env(a.opt_str(0).as_deref(), &keys))
        }
        "hasHead" => to_json(git::has_head(&a.str(0).unwrap_or_default()).await),
        "currentOperation" => j!(git::current_operation(&a.str(0)?).await?),
        "log" => j!(git::log(&a.str(0)?, a.u32(1)?).await?),
        "commitDetails" => j!(git::commit_details(&a.str(0)?, &a.str(1)?).await?),
        "diff" => j!(git::diff(&a.str(0)?, &a.req(1)?).await?),
        "status" => j!(git::status(&a.str(0)?).await?),
        "remotes" => j!(git::remotes(&a.str(0)?).await?),
        "branches" => j!(git::branches(&a.str(0)?).await?),
        "stashes" => j!(git::stashes(&a.str(0)?).await?),
        "tags" => j!(git::tags(&a.str(0)?).await?),
        "lastCommitMessage" => j!(git::last_commit_message(&a.str(0)?).await?),
        "stage" => j!(git::stage(&a.str(0)?, &a.strings(1)?).await?),
        "unstage" => j!(git::unstage(&a.str(0)?, &a.strings(1)?).await?),
        "discard" => j!(git::discard(&a.str(0)?, &a.strings(1)?, &a.strings(2)?).await?),
        "resolveConflict" => j!(git::resolve_conflict(&a.str(0)?, &a.str(1)?, &a.str(2)?).await?),
        "applyPatch" => {
            #[derive(serde::Deserialize, Default)]
            struct O {
                cached: bool,
                reverse: bool,
            }
            async {
                let o: O = a.de(2)?;
                to_json(git::apply_patch(&a.str(0)?, &a.str(1)?, o.cached, o.reverse).await?)
            }
            .await
        }
        "commit" => j!(git::commit(&a.str(0)?, &a.str(1)?, a.bool(2)).await?),
        "checkout" => j!(git::checkout(&a.str(0)?, &a.str(1)?, a.mode(2)?).await?),
        "checkoutRemoteBranch" => j!(git::checkout_remote_branch(&a.str(0)?, &a.str(1)?, &a.str(2)?, a.mode(3)?).await?),
        "createBranch" => j!(git::create_branch(&a.str(0)?, &a.str(1)?, &a.str(2)?, a.bool(3)).await?),
        "deleteBranch" => j!(git::delete_branch(&a.str(0)?, &a.str(1)?, a.bool(2)).await?),
        "deleteRemoteBranch" => j!(git::delete_remote_branch(&a.str(0)?, &a.str(1)?, &a.str(2)?).await?),
        "renameBranch" => j!(git::rename_branch(&a.str(0)?, &a.str(1)?, &a.str(2)?).await?),
        "setUpstream" => j!(git::set_upstream(&a.str(0)?, &a.str(1)?, &a.str(2)?).await?),
        "moveBranch" => j!(git::move_branch(&a.str(0)?, &a.str(1)?, &a.str(2)?).await?),
        "merge" => j!(git::merge(&a.str(0)?, &a.str(1)?, a.bool(2), a.mode(3)?).await?),
        "rebase" => j!(git::rebase(&a.str(0)?, &a.str(1)?, a.mode(2)?).await?),
        "mergeInto" => j!(git::merge_into(&a.str(0)?, &a.str(1)?, &a.str(2)?, a.bool(3), a.mode(4)?).await?),
        "rebaseBranch" => j!(git::rebase_branch(&a.str(0)?, &a.str(1)?, &a.str(2)?, a.mode(3)?).await?),
        "cherryPick" => j!(git::cherry_pick(&a.str(0)?, &a.strings(1)?).await?),
        "revert" => j!(git::revert(&a.str(0)?, &a.strings(1)?).await?),
        "reset" => j!(git::reset(&a.str(0)?, &a.str(1)?, &a.str(2)?).await?),
        "continueOperation" => j!(git::continue_operation(&a.str(0)?).await?),
        "abortOperation" => j!(git::abort_operation(&a.str(0)?).await?),
        "fetch" => j!(git::fetch(&a.str(0)?, a.opt_str(1).as_deref(), a.bool(2)).await?),
        "pull" => j!(git::pull(&a.str(0)?, &a.str(1)?, &a.str(2)?, a.bool(3), a.mode(4)?).await?),
        "push" => j!(git::push(&a.str(0)?, &a.str(1)?, &a.str(2)?, &a.req(3)?).await?),
        "addRemote" => j!(git::add_remote(&a.str(0)?, &a.str(1)?, &a.str(2)?).await?),
        "removeRemote" => j!(git::remove_remote(&a.str(0)?, &a.str(1)?).await?),
        "renameRemote" => j!(git::rename_remote(&a.str(0)?, &a.str(1)?, &a.str(2)?).await?),
        "setRemoteUrl" => j!(git::set_remote_url(&a.str(0)?, &a.str(1)?, &a.str(2)?).await?),
        "stashSave" => j!(git::stash_save(&a.str(0)?, &a.str(1)?, a.bool(2)).await?),
        "stashApply" => j!(git::stash_apply(&a.str(0)?, a.u32(1)?, a.bool(2)).await?),
        "stashDrop" => j!(git::stash_drop(&a.str(0)?, a.u32(1)?).await?),
        "createTag" => j!(git::create_tag(&a.str(0)?, &a.str(1)?, &a.str(2)?, &a.str(3)?).await?),
        "deleteTag" => j!(git::delete_tag(&a.str(0)?, &a.str(1)?).await?),
        "pushTag" => j!(git::push_tag(&a.str(0)?, &a.str(1)?, &a.str(2)?).await?),
        "fetchAndCheckout" => j!(git::fetch_and_checkout(&a.str(0)?, &a.str(1)?, &a.str(2)?, &a.str(3)?, a.mode(4)?).await?),
        "worktrees" => j!(git::worktrees(&a.str(0)?).await?),
        "addWorktree" => j!(git::add_worktree(&a.str(0)?, &a.str(1)?, &a.req(2)?).await?),
        "removeWorktree" => j!(git::remove_worktree(&a.str(0)?, &a.str(1)?, a.bool(2)).await?),
        "lockWorktree" => j!(git::lock_worktree(&a.str(0)?, &a.str(1)?, a.bool(2)).await?),
        "pruneWorktrees" => j!(git::prune_worktrees(&a.str(0)?).await?),
        "fileHistory" => j!(git::file_history(&a.str(0)?, &a.str(1)?, a.u32(2)?).await?),
        "blame" => j!(git::blame(&a.str(0)?, &a.str(1)?, a.opt_str(2).as_deref()).await?),
        "listTree" => j!(git::list_tree(&a.str(0)?, &a.str(1)?).await?),
        "readWorkingFile" => j!(git::read_working_file(&a.str(0)?, &a.str(1)?)?),
        "conflictFile" => j!(git::conflict_file(&a.str(0)?, &a.str(1)?).await?),
        "saveResolution" => j!(git::save_resolution(&a.str(0)?, &a.str(1)?, &a.str(2)?, a.bool(3)).await?),
        "restartConflict" => j!(git::restart_conflict(&a.str(0)?, &a.str(1)?).await?),
        "resolveDelete" => j!(git::resolve_delete(&a.str(0)?, &a.str(1)?).await?),
        "hasSubmodules" => to_json(git::has_submodules(&a.str(0).unwrap_or_default())),
        "submodules" => j!(git::submodules(&a.str(0)?).await?),
        "submoduleUpdate" => {
            let init = a.0.get(2).and_then(Value::as_bool).unwrap_or(true);
            j!(git::submodule_update(&a.str(0)?, &a.strings(1)?, init).await?)
        }
        "syncSubmodulesAfterChange" => j!(git::sync_submodules_after_change(&a.str(0)?).await?),
        "submoduleDiff" => j!(git::submodule_diff(&a.str(0)?, &a.req(1)?).await?),
        "listFiles" => j!(git::list_files(&a.str(0)?).await?),
        "fileAt" => j!(git::file_at(&a.str(0)?, &a.str(1)?, &a.str(2)?).await?),
        "searchChanges" => {
            j!(git::search_changes(&a.str(0)?, &a.str(1)?, a.bool(2), a.opt_str(3).as_deref(), a.u32(4)?).await?)
        }
        // undo history (history.rs), for tests/rust/history.ts
        "historyBegin" => {
            #[derive(serde::Deserialize, Default)]
            #[serde(rename_all = "camelCase")]
            struct O {
                discard: Option<crate::history::DiscardArgs>,
                hard_reset: Option<bool>,
                #[serde(rename = "move")]
                mv: Option<String>,
            }
            async {
                let o: O = a.de(1)?;
                let mv = o.mv.as_deref().map(|m| match m {
                    "soft" => crate::history::Move::Soft,
                    "mixed" => crate::history::Move::Mixed,
                    _ => crate::history::Move::Keep,
                });
                let opts = crate::history::RecordOpts { discard: o.discard, hard_reset: o.hard_reset.unwrap_or(false), mv };
                let p = crate::history::begin(&a.str(0)?, opts).await?;
                let id = PENDING_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                PENDING.lock().unwrap().insert(id, p);
                to_json(id)
            }
            .await
        }
        "historyFinish" => {
            async {
                let id = a.0.first().and_then(Value::as_u64).ok_or("bad id")?;
                let p = PENDING.lock().unwrap().remove(&id).ok_or("unknown pending action")?;
                let kind = crate::history::Kind::parse(&a.str(2)?).ok_or("bad kind")?;
                to_json(crate::history::finish(p, &a.str(1)?, kind).await?)
            }
            .await
        }
        "historyState" => j!(crate::history::state(&a.str(0)?).await),
        // the TS functions default to carry mode
        "historyUndo" => j!(crate::history::undo(&a.str(0)?, a.de::<Option<AutoStash>>(1)?.unwrap_or(AutoStash::Carry)).await?),
        "historyRedo" => j!(crate::history::redo(&a.str(0)?, a.de::<Option<AutoStash>>(1)?.unwrap_or(AutoStash::Carry)).await?),
        "historyClear" => to_json(crate::history::clear(&a.str(0).unwrap_or_default())),
        "repoJoin" => to_json(crate::paths::repo_join(&a.str(0).unwrap_or_default(), &a.str(1).unwrap_or_default())),
        _ => return None,
    };
    Some(r)
}

/// Folder name git would use for a clone URL.
pub fn repo_name_from_url(url: &str) -> String {
    let t = url.trim().trim_end_matches('/');
    let t = t.strip_suffix(".git").unwrap_or(t);
    let base = crate::paths::basename(t);
    let base = base.rsplit(':').next().unwrap_or("").to_string();
    if base.is_empty() {
        "repo".into()
    } else {
        base
    }
}
