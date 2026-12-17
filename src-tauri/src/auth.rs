//! Per-repository credentials for git network commands (port of src/main/auth.ts).
//!
//! HTTPS: a token is sent as an `Authorization: Basic` header scoped to the account's
//! host, passed through GIT_CONFIG_COUNT/KEY/VALUE environment variables, so the token
//! never appears in the process list or in .git/config.
//! SSH: the account's private key is used via GIT_SSH_COMMAND with IdentitiesOnly, so the
//! right GitHub/GitLab user is picked even when you have several keys for the same host.

use crate::git::{self, Env};
use crate::paths::{is_wsl_path, windows_to_mnt};
use crate::remote_url::parse_remote_url;
use crate::settings::{resolve_account, FullAccount};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use std::collections::HashSet;

fn basic_user(a: &FullAccount) -> String {
    if !a.public.username.is_empty() {
        return a.public.username.clone();
    }
    if a.public.kind == "gitlab" { "oauth2" } else { "x-access-token" }.into()
}

fn ssh_quote(p: &str) -> String {
    let clean = p.replace('\\', "/");
    // keep ~ outside the quotes so the shell git uses for GIT_SSH_COMMAND expands it
    match clean.strip_prefix("~/") {
        Some(rest) => format!("~/\"{}\"", rest.replace('"', "\\\"")),
        None => format!("\"{}\"", clean.replace('"', "\\\"")),
    }
}

/// The ssh key to use; inside WSL prefer the WSL key, else map C:\... to /mnt/c/...
fn key_for(a: &FullAccount, wsl: bool) -> String {
    let p = &a.public;
    if !wsl {
        return p.ssh_key_path.clone();
    }
    if !p.wsl_ssh_key_path.is_empty() {
        return p.wsl_ssh_key_path.clone();
    }
    if p.ssh_key_path.is_empty() {
        return String::new();
    }
    windows_to_mnt(&p.ssh_key_path).unwrap_or_else(|| p.ssh_key_path.clone())
}

/// Environment for a set of accounts. `ssh_account` decides which key ssh uses.
pub fn env_for(accounts: &[FullAccount], ssh_account: Option<&FullAccount>, wsl: bool) -> Env {
    let mut env = Env::new();
    let mut i = 0;
    let mut seen = HashSet::new();
    for a in accounts {
        let Some(token) = a.token.as_deref().filter(|t| !t.is_empty()) else { continue };
        if !seen.insert(a.public.host.clone()) {
            continue;
        }
        let basic = B64.encode(format!("{}:{token}", basic_user(a)));
        env.insert(format!("GIT_CONFIG_KEY_{i}"), format!("http.https://{}/.extraHeader", a.public.host));
        env.insert(format!("GIT_CONFIG_VALUE_{i}"), format!("Authorization: Basic {basic}"));
        i += 1;
    }
    if i > 0 {
        env.insert("GIT_CONFIG_COUNT".into(), i.to_string());
    }
    let key = ssh_account.map(|a| key_for(a, wsl)).unwrap_or_default();
    if !key.is_empty() {
        env.insert("GIT_SSH_COMMAND".into(), format!("ssh -i {} -o IdentitiesOnly=yes", ssh_quote(&key)));
    }
    env
}

fn is_http(url: &str) -> bool {
    let l = url.to_ascii_lowercase();
    l.starts_with("http:") || l.starts_with("https:")
}

/// Credentials for a command in `repo` that talks to `remote` (None = every remote).
pub async fn env_for_repo(repo: String, remote: Option<String>) -> git::Result<Env> {
    let remotes = git::remotes(&repo).await.unwrap_or_default();
    let wsl = is_wsl_path(&repo);
    let mut accounts = Vec::new();
    let mut ssh_accounts = Vec::new();
    for r in remotes.iter().filter(|r| remote.as_ref().is_none_or(|n| &r.name == n)) {
        let mut urls = vec![r.fetch_url.as_str()];
        if r.push_url != r.fetch_url {
            urls.push(r.push_url.as_str());
        }
        for url in urls {
            let Some(parsed) = parse_remote_url(url) else { continue };
            let (Some(account), _) = resolve_account(Some(&repo), &parsed.host) else { continue };
            if !is_http(url) && !key_for(&account, wsl).is_empty() {
                ssh_accounts.push(account.clone());
            }
            accounts.push(account);
        }
    }
    // Only set an ssh key when it is unambiguous for this command.
    let keys: HashSet<String> = ssh_accounts.iter().map(|a| key_for(a, wsl)).collect();
    Ok(env_for(&accounts, if keys.len() == 1 { ssh_accounts.first() } else { None }, wsl))
}

/// Credentials for cloning `url` with a specific account.
pub fn env_for_clone(url: &str, account: Option<&FullAccount>, target: &str) -> Env {
    match account {
        None => Env::new(),
        Some(a) => env_for(std::slice::from_ref(a), if is_http(url) { None } else { Some(a) }, is_wsl_path(target)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::Account;

    fn acc(host: &str, token: Option<&str>, key: &str) -> FullAccount {
        FullAccount {
            public: Account {
                id: host.into(),
                label: host.into(),
                host: host.into(),
                kind: "github".into(),
                username: String::new(),
                has_token: token.is_some(),
                ssh_key_path: key.into(),
                wsl_ssh_key_path: String::new(),
                name: String::new(),
                email: String::new(),
            },
            token: token.map(String::from),
        }
    }

    #[test]
    fn headers_and_keys() {
        let a = acc("github.com", Some("tok"), r"C:\Users\me\.ssh\id_work");
        let env = env_for(&[a.clone(), a.clone()], Some(&a), true);
        assert_eq!(env["GIT_CONFIG_COUNT"], "1");
        assert_eq!(env["GIT_CONFIG_KEY_0"], "http.https://github.com/.extraHeader");
        assert_eq!(env["GIT_CONFIG_VALUE_0"], format!("Authorization: Basic {}", B64.encode("x-access-token:tok")));
        assert_eq!(env["GIT_SSH_COMMAND"], "ssh -i \"/mnt/c/Users/me/.ssh/id_work\" -o IdentitiesOnly=yes");
        assert_eq!(ssh_quote("~/.ssh/id \"x\""), "~/\".ssh/id \\\"x\\\"\"");
        assert!(env_for_clone("https://github.com/o/r", Some(&acc("github.com", None, "k")), "/tmp/x").is_empty());
    }
}
