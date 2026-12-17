//! GitHub and GitLab (cloud or self-hosted) pull/merge request support
//! (port of src/main/providers.ts).

use crate::git::{self, Result};
use crate::remote_url::parse_remote_url;
use crate::settings::{accounts_for_host, prefs, resolve_account};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RemoteProvider {
    pub remote: String,
    pub kind: Option<String>,
    pub host: String,
    pub path: String,
    pub web_url: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PullRequest {
    pub number: u64,
    pub title: String,
    pub author: String,
    pub source_branch: String,
    pub target_branch: String,
    pub url: String,
    pub draft: bool,
    pub updated_at: String,
    pub from_fork: bool,
}

#[derive(Deserialize, Debug)]
pub struct CreatePrInput {
    pub title: String,
    #[serde(default)]
    pub body: String,
    pub head: String,
    pub base: String,
    #[serde(default)]
    pub draft: bool,
}

fn detect_kind(host: &str) -> Option<String> {
    if let Some(a) = accounts_for_host(host).into_iter().find(|a| a.kind != "other") {
        return Some(a.kind);
    }
    if host == "github.com" {
        return Some("github".into());
    }
    if host == "gitlab.com" || host.contains("gitlab") {
        return Some("gitlab".into());
    }
    None
}

pub async fn remote_providers(repo: &str) -> Result<Vec<RemoteProvider>> {
    Ok(git::remotes(repo)
        .await?
        .into_iter()
        .map(|r| {
            let url = if r.push_url.is_empty() { &r.fetch_url } else { &r.push_url };
            match parse_remote_url(url) {
                None => RemoteProvider { remote: r.name, kind: None, host: String::new(), path: String::new(), web_url: String::new() },
                Some(p) => RemoteProvider {
                    remote: r.name,
                    kind: detect_kind(&p.host),
                    web_url: format!("https://{}/{}", p.host, p.path),
                    host: p.host,
                    path: p.path,
                },
            }
        })
        .collect())
}

struct Ctx {
    kind: String,
    host: String,
    path: String,
    token: Option<String>,
    api_base: String,
}

impl Ctx {
    fn github(&self) -> bool {
        self.kind == "github"
    }
    /// GitLab project id: the URL-encoded path
    fn gid(&self) -> String {
        urlencoding::encode(&self.path).into_owned()
    }
}

async fn provider_for(repo: &str, remote: &str) -> Result<Ctx> {
    let p = remote_providers(repo).await?.into_iter().find(|x| x.remote == remote);
    let Some((p, kind)) = p.and_then(|p| p.kind.clone().filter(|k| k != "other").map(|k| (p, k))) else {
        return Err(format!(
            "Remote \"{remote}\" is not a recognised GitHub/GitLab remote. Add an account for its host in Settings to tell Squidgit which kind it is."
        ));
    };
    let token = resolve_account(Some(repo), &p.host).0.and_then(|a| a.token);
    let api_base = if kind == "github" {
        if p.host == "github.com" {
            "https://api.github.com".to_string()
        } else {
            format!("https://{}/api/v3", p.host) // GitHub Enterprise Server
        }
    } else {
        format!("https://{}/api/v4", p.host)
    };
    Ok(Ctx { kind, host: p.host, path: p.path, token, api_base })
}

async fn api(ctx: &Ctx, path: &str, method: &str, body: Option<Value>) -> Result<Value> {
    let client = reqwest::Client::new();
    let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    let mut req = client.request(m, format!("{}{path}", ctx.api_base)).header("Accept", "application/json").header("User-Agent", "Squidgit");
    if let Some(t) = &ctx.token {
        req = if ctx.github() { req.header("Authorization", format!("Bearer {t}")) } else { req.header("PRIVATE-TOKEN", t) };
    }
    if ctx.github() {
        req = req.header("X-GitHub-Api-Version", "2022-11-28");
    }
    if let Some(b) = body {
        req = req.json(&b);
    }
    let res = req.send().await.map_err(|e| format!("{} API: {e}", ctx.host))?;
    let status = res.status();
    let text = res.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let mut msg = text.clone();
        if let Ok(j) = serde_json::from_str::<Value>(&text) {
            let m = j.get("message").or_else(|| j.get("error")).cloned().unwrap_or(Value::String(text.clone()));
            msg = match m {
                Value::String(s) => s,
                other => other.to_string(),
            };
            if let Some(errors) = j.get("errors").and_then(Value::as_array) {
                let parts: Vec<String> =
                    errors.iter().map(|e| e.get("message").and_then(Value::as_str).map_or_else(|| e.to_string(), String::from)).collect();
                msg += &format!(": {}", parts.join(", "));
            }
        }
        let code = status.as_u16();
        let hint = if code == 401 || code == 404 { " (check the access token in Settings)" } else { "" };
        return Err(format!("{} API {code}: {msg}{hint}", ctx.host));
    }
    if text.is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

fn s(v: &Value, ptr: &str) -> String {
    v.pointer(ptr).and_then(Value::as_str).unwrap_or("").to_string()
}

fn from_github(pr: &Value) -> PullRequest {
    let head_repo = pr.pointer("/head/repo").filter(|r| !r.is_null());
    PullRequest {
        number: pr["number"].as_u64().unwrap_or(0),
        title: s(pr, "/title"),
        author: s(pr, "/user/login"),
        source_branch: s(pr, "/head/ref"),
        target_branch: s(pr, "/base/ref"),
        url: s(pr, "/html_url"),
        draft: pr["draft"].as_bool().unwrap_or(false),
        updated_at: s(pr, "/updated_at"),
        from_fork: head_repo.is_some_and(|r| r.get("full_name") != pr.pointer("/base/repo/full_name")),
    }
}

fn from_gitlab(mr: &Value) -> PullRequest {
    PullRequest {
        number: mr["iid"].as_u64().unwrap_or(0),
        title: s(mr, "/title"),
        author: s(mr, "/author/username"),
        source_branch: s(mr, "/source_branch"),
        target_branch: s(mr, "/target_branch"),
        url: s(mr, "/web_url"),
        draft: mr.get("draft").or_else(|| mr.get("work_in_progress")).and_then(Value::as_bool).unwrap_or(false),
        updated_at: s(mr, "/updated_at"),
        from_fork: mr.get("source_project_id") != mr.get("target_project_id"),
    }
}

pub async fn list_pull_requests(repo: &str, remote: &str) -> Result<Vec<PullRequest>> {
    let ctx = provider_for(repo, remote).await?;
    let (list, conv): (Value, fn(&Value) -> PullRequest) = if ctx.github() {
        let path = format!("/repos/{}/pulls?state=open&per_page=50&sort=updated&direction=desc", ctx.path);
        (api(&ctx, &path, "GET", None).await?, from_github)
    } else {
        let path = format!("/projects/{}/merge_requests?state=opened&per_page=50&order_by=updated_at", ctx.gid());
        (api(&ctx, &path, "GET", None).await?, from_gitlab)
    };
    Ok(list.as_array().map(|a| a.iter().map(conv).collect()).unwrap_or_default())
}

pub async fn create_pull_request(repo: &str, remote: &str, input: CreatePrInput) -> Result<PullRequest> {
    let ctx = provider_for(repo, remote).await?;
    if ctx.token.is_none() {
        return Err(format!("Add an access token for {} in Settings to create pull requests.", ctx.host));
    }
    if ctx.github() {
        let body = json!({ "title": input.title, "body": input.body, "head": input.head, "base": input.base, "draft": input.draft });
        let pr = api(&ctx, &format!("/repos/{}/pulls", ctx.path), "POST", Some(body)).await?;
        return Ok(from_github(&pr));
    }
    let title = if input.draft && !input.title.to_lowercase().starts_with("draft:") { format!("Draft: {}", input.title) } else { input.title };
    let body = json!({
        "title": title,
        "description": input.body,
        "source_branch": input.head,
        "target_branch": input.base,
        "remove_source_branch": false
    });
    let mr = api(&ctx, &format!("/projects/{}/merge_requests", ctx.gid()), "POST", Some(body)).await?;
    Ok(from_gitlab(&mr))
}

pub async fn default_branch(repo: &str, remote: &str) -> Option<String> {
    // Ask git first (works offline), then the API.
    if let Ok(r) = git::run(repo, &["symbolic-ref", "--short", &format!("refs/remotes/{remote}/HEAD")]).await {
        let name = r.trim().get(remote.len() + 1..).unwrap_or("").to_string();
        return Some(name).filter(|n| !n.is_empty());
    }
    let ctx = provider_for(repo, remote).await.ok()?;
    let path = if ctx.github() { format!("/repos/{}", ctx.path) } else { format!("/projects/{}", ctx.gid()) };
    let info = api(&ctx, &path, "GET", None).await.ok()?;
    info["default_branch"].as_str().map(String::from)
}

pub async fn checkout_pull_request(repo: &str, remote: &str, pr: &PullRequest) -> Result<String> {
    let ctx = provider_for(repo, remote).await?;
    let mode = prefs().auto_stash;
    if !pr.from_fork {
        git::fetch(repo, Some(remote), false).await?;
        return git::checkout_remote_branch(repo, &format!("{remote}/{}", pr.source_branch), &pr.source_branch, mode).await;
    }
    let local = format!("pr/{}", pr.number);
    let src = if ctx.github() { format!("refs/pull/{}/head", pr.number) } else { format!("refs/merge-requests/{}/head", pr.number) };
    git::fetch_and_checkout(repo, remote, &src, &local, mode).await
}

/// Merge a PR/MR on the server (like GitKraken's "Merge pull request").
pub async fn merge_pull_request(repo: &str, remote: &str, pr: &PullRequest, method: &str, delete_branch: bool) -> Result<String> {
    let ctx = provider_for(repo, remote).await?;
    if ctx.token.is_none() {
        return Err(format!("Add an access token for {} in Accounts to merge.", ctx.host));
    }
    if ctx.github() {
        let r = api(&ctx, &format!("/repos/{}/pulls/{}/merge", ctx.path, pr.number), "PUT", Some(json!({ "merge_method": method }))).await?;
        if delete_branch && !pr.from_fork {
            let branch = urlencoding::encode(&pr.source_branch).replace("%2F", "/");
            let _ = api(&ctx, &format!("/repos/{}/git/refs/heads/{branch}", ctx.path), "DELETE", None).await;
        }
        let _ = git::fetch(repo, Some(remote), true).await;
        return Ok(r["message"].as_str().map_or_else(|| format!("Merged #{}", pr.number), String::from));
    }
    if method == "rebase" {
        api(&ctx, &format!("/projects/{}/merge_requests/{}/rebase", ctx.gid(), pr.number), "PUT", None).await?;
        return Err("GitLab started rebasing the MR on the server. Wait a moment, then merge again with \"merge\".".into());
    }
    let body = json!({ "squash": method == "squash", "should_remove_source_branch": delete_branch });
    api(&ctx, &format!("/projects/{}/merge_requests/{}/merge", ctx.gid(), pr.number), "PUT", Some(body)).await?;
    let _ = git::fetch(repo, Some(remote), true).await;
    Ok(format!("Merged !{}", pr.number))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_prs() {
        let gh = json!({
            "number": 7, "title": "T", "user": { "login": "mez" }, "html_url": "u", "draft": true, "updated_at": "d",
            "head": { "ref": "feat", "repo": { "full_name": "fork/r" } }, "base": { "ref": "main", "repo": { "full_name": "o/r" } }
        });
        let p = from_github(&gh);
        assert_eq!((p.number, p.source_branch.as_str(), p.from_fork, p.draft), (7, "feat", true, true));
        let gl = json!({ "iid": 3, "title": "M", "source_branch": "a", "target_branch": "b", "work_in_progress": true,
            "source_project_id": 1, "target_project_id": 1 });
        let m = from_gitlab(&gl);
        assert_eq!((m.number, m.draft, m.from_fork), (3, true, false));
    }
}
