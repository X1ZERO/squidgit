//! Settings file: recent repos, accounts, preferences, workspaces and tabs
//! (port of src/main/settings.ts). Same file and folder as the Electron app used, so
//! everything but saved tokens carries over (see `token_of`).

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

type Result<T> = std::result::Result<T, String>;

/// Repo-level choice meaning "don't use a saved account, use git's own credentials".
pub const SYSTEM: &str = "system";

/// macOS Keychain / Windows Credential Manager service name for account tokens.
#[cfg(any(target_os = "macos", windows))]
const KEYRING_SERVICE: &str = "dev.mez.squidgit";

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct StoredAccount {
    pub id: String,
    pub label: String,
    pub host: String,
    pub kind: String,
    pub username: String,
    pub ssh_key_path: String,
    pub wsl_ssh_key_path: String,
    pub name: String,
    pub email: String,
    /// base64 token, or empty when it lives in the OS keychain (`store` = "keyring")
    pub token: String,
    /// Electron: encrypted with safeStorage. Tauri: kept in the OS keychain.
    pub encrypted: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub store: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub label: String,
    pub host: String,
    pub kind: String,
    pub username: String,
    pub has_token: bool,
    pub ssh_key_path: String,
    pub wsl_ssh_key_path: String,
    pub name: String,
    pub email: String,
}

/// An account with its token, for credentials and API calls.
#[derive(Clone, Debug)]
pub struct FullAccount {
    pub public: Account,
    pub token: Option<String>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AccountInput {
    pub id: Option<String>,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub token: String,
    #[serde(default)]
    pub ssh_key_path: String,
    #[serde(default)]
    pub wsl_ssh_key_path: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub email: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub repos: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Tabs {
    pub paths: Vec<Option<String>>,
    pub active: u32,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Settings {
    recent: Vec<String>,
    accounts: Vec<StoredAccount>,
    /// repo path -> host -> account id
    repo_accounts: HashMap<String, HashMap<String, String>>,
    prefs: Map<String, Value>,
    workspaces: Vec<Workspace>,
    tabs: Tabs,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Prefs {
    pub theme: String,
    pub author_photos: bool,
    pub auto_stash: crate::git::AutoStash,
    pub clone_dir: String,
    pub clone_by_owner: bool,
    pub editor: String,
    pub auto_update: bool,
    pub submodules: String,
    pub zoom: f64,
    pub palette: Map<String, Value>,
}

/// One lock around every read-modify-write of the file (commands run concurrently).
static LOCK: Mutex<()> = Mutex::new(());

/// The app's data folder: the same one Electron used (`<config dir>/Squidgit`), or
/// SQUIDGIT_USER_DATA for automated tests.
pub fn user_data() -> PathBuf {
    if let Ok(d) = std::env::var("SQUIDGIT_USER_DATA") {
        return PathBuf::from(d);
    }
    dirs::config_dir().unwrap_or_else(std::env::temp_dir).join("Squidgit")
}

fn file() -> PathBuf {
    user_data().join("settings.json")
}

fn load() -> Settings {
    let mut s: Settings = std::fs::read_to_string(file())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok()) // corrupted file: start fresh
        .unwrap_or_default();
    // older versions stored one account per host without an id/label
    for a in &mut s.accounts {
        if a.id.is_empty() {
            a.id = if a.host.is_empty() { uuid::Uuid::new_v4().to_string() } else { a.host.clone() };
        }
        if a.label.is_empty() {
            a.label = if a.host.is_empty() { "Account".into() } else { a.host.clone() };
        }
        if a.kind.is_empty() {
            a.kind = "github".into();
        }
    }
    s
}

fn save(s: &Settings) -> Result<()> {
    std::fs::create_dir_all(user_data()).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    std::fs::write(file(), text).map_err(|e| e.to_string())
}

/// Read-modify-write under the lock.
fn update<T>(f: impl FnOnce(&mut Settings) -> Result<T>) -> Result<T> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = load();
    let r = f(&mut s)?;
    save(&s)?;
    Ok(r)
}

fn read() -> Settings {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    load()
}

// ---------------------------------------------------------------- recent repos

pub fn recent_repos() -> Vec<String> {
    read().recent
}

pub fn add_recent(path: &str) -> Result<()> {
    update(|s| {
        s.recent.retain(|p| p != path);
        s.recent.insert(0, path.to_string());
        s.recent.truncate(30);
        Ok(())
    })
}

pub fn forget_recent(path: &str) -> Result<()> {
    update(|s| {
        s.recent.retain(|p| p != path);
        Ok(())
    })
}

// ---------------------------------------------------------------- preferences

/// Keep only valid #rrggbb colours (port of sanitizePalette in src/shared/palette.ts).
fn sanitize_palette(p: Option<&Value>) -> Map<String, Value> {
    let mut out = Map::new();
    let Some(Value::Object(obj)) = p else { return out };
    for k in ["accent", "bg", "panel", "text"] {
        if let Some(Value::String(v)) = obj.get(k) {
            let ok = v.len() == 7 && v.starts_with('#') && v[1..].chars().all(|c| c.is_ascii_hexdigit());
            if ok {
                out.insert(k.into(), Value::String(v.to_lowercase()));
            }
        }
    }
    out
}

fn prefs_of(p: &Map<String, Value>) -> Prefs {
    let s = |k: &str| p.get(k).and_then(Value::as_str);
    let b = |k: &str, d: bool| p.get(k).and_then(Value::as_bool).unwrap_or(d);
    let theme = s("theme").filter(|t| ["light", "dark", "dark-plain", "system"].contains(t)).unwrap_or("light");
    let clone_dir = s("cloneDir").filter(|d| !d.is_empty()).map(String::from).unwrap_or_else(|| {
        dirs::home_dir().unwrap_or_default().join("Projects").to_string_lossy().into_owned()
    });
    Prefs {
        theme: theme.into(),
        author_photos: b("authorPhotos", true),
        auto_stash: p.get("autoStash").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or(crate::git::AutoStash::Carry),
        clone_dir,
        clone_by_owner: b("cloneByOwner", false),
        editor: s("editor").unwrap_or("").into(),
        auto_update: b("autoUpdate", true),
        submodules: if s("submodules") == Some("off") { "off" } else { "auto" }.into(),
        zoom: p.get("zoom").and_then(Value::as_f64).map_or(0.0, |z| z.clamp(-3.0, 4.0)),
        palette: sanitize_palette(p.get("palette")),
    }
}

pub fn prefs() -> Prefs {
    prefs_of(&read().prefs)
}

pub fn set_prefs(patch: Map<String, Value>) -> Result<Prefs> {
    update(|s| {
        s.prefs.extend(patch);
        Ok(prefs_of(&s.prefs))
    })
}

// ---------------------------------------------------------------- accounts

fn norm_host(h: &str) -> String {
    let mut h = h.trim().to_lowercase();
    if let Some(i) = h.find("://") {
        if h[..i].chars().all(|c| c.is_ascii_lowercase()) {
            h = h[i + 3..].to_string();
        }
    }
    if let Some(i) = h.find('@') {
        h = h[i + 1..].to_string();
    }
    if let Some(i) = h.find(['/', ':']) {
        h.truncate(i);
    }
    h
}

/// Tokens the Electron version encrypted with its own safeStorage key can't be read here.
fn electron_encrypted(a: &StoredAccount) -> bool {
    a.encrypted && a.store.is_none()
}

fn to_public(a: &StoredAccount) -> Account {
    Account {
        id: a.id.clone(),
        label: a.label.clone(),
        host: a.host.clone(),
        kind: a.kind.clone(),
        username: a.username.clone(),
        has_token: (!a.token.is_empty() || a.store.is_some()) && !electron_encrypted(a),
        ssh_key_path: a.ssh_key_path.clone(),
        wsl_ssh_key_path: a.wsl_ssh_key_path.clone(),
        name: a.name.clone(),
        email: a.email.clone(),
    }
}

pub fn accounts() -> Vec<Account> {
    read().accounts.iter().map(to_public).collect()
}

#[cfg(any(target_os = "macos", windows))]
fn keyring_set(id: &str, token: &str) -> bool {
    keyring::Entry::new(KEYRING_SERVICE, id).and_then(|e| e.set_password(token)).is_ok()
}
#[cfg(not(any(target_os = "macos", windows)))]
fn keyring_set(_id: &str, _token: &str) -> bool {
    false
}

#[cfg(any(target_os = "macos", windows))]
fn keyring_get(id: &str) -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, id).and_then(|e| e.get_password()).ok()
}
#[cfg(not(any(target_os = "macos", windows)))]
fn keyring_get(_id: &str) -> Option<String> {
    None
}

#[cfg(any(target_os = "macos", windows))]
fn keyring_delete(id: &str) {
    if let Ok(e) = keyring::Entry::new(KEYRING_SERVICE, id) {
        let _ = e.delete_credential();
    }
}
#[cfg(not(any(target_os = "macos", windows)))]
fn keyring_delete(_id: &str) {}

pub fn save_account(input: AccountInput) -> Result<Account> {
    update(|s| {
        let existing = input.id.as_ref().and_then(|id| s.accounts.iter().find(|a| &a.id == id)).cloned();
        let host = norm_host(&input.host);
        if host.is_empty() {
            return Err("Host is required".into());
        }
        let id = existing.as_ref().map_or_else(|| uuid::Uuid::new_v4().to_string(), |a| a.id.clone());
        let (mut token, mut encrypted, mut store) = existing
            .as_ref()
            .map_or((String::new(), false, None), |a| (a.token.clone(), a.encrypted, a.store.clone()));
        let new_token = input.token.trim();
        if !new_token.is_empty() {
            // the OS keychain when there is one, else base64 in the file (as Electron did without safeStorage)
            if keyring_set(&id, new_token) {
                (token, encrypted, store) = (String::new(), true, Some("keyring".into()));
            } else {
                (token, encrypted, store) = (B64.encode(new_token), false, None);
            }
        }
        let username = input.username.trim().to_string();
        let label = match input.label.trim() {
            "" => format!("{}@{host}", if username.is_empty() { "account" } else { &username }),
            l => l.to_string(),
        };
        let stored = StoredAccount {
            id,
            label,
            host,
            kind: input.kind,
            username,
            ssh_key_path: input.ssh_key_path.trim().into(),
            wsl_ssh_key_path: input.wsl_ssh_key_path.trim().into(),
            name: input.name.trim().into(),
            email: input.email.trim().into(),
            token,
            encrypted,
            store,
        };
        match s.accounts.iter_mut().find(|a| a.id == stored.id) {
            Some(slot) => *slot = stored.clone(),
            None => s.accounts.push(stored.clone()),
        }
        Ok(to_public(&stored))
    })
}

pub fn remove_account(id: &str) -> Result<()> {
    update(|s| {
        if s.accounts.iter().any(|a| a.id == id && a.store.is_some()) {
            keyring_delete(id);
        }
        s.accounts.retain(|a| a.id != id);
        for hosts in s.repo_accounts.values_mut() {
            hosts.retain(|_, acc| acc != id);
        }
        Ok(())
    })
}

fn token_of(a: &StoredAccount) -> Option<String> {
    if a.store.as_deref() == Some("keyring") {
        return keyring_get(&a.id);
    }
    if a.token.is_empty() || electron_encrypted(a) {
        return None;
    }
    B64.decode(&a.token).ok().and_then(|b| String::from_utf8(b).ok())
}

fn full(a: &StoredAccount) -> FullAccount {
    FullAccount { public: to_public(a), token: token_of(a) }
}

pub fn account_by_id(id: &str) -> Option<FullAccount> {
    read().accounts.iter().find(|a| a.id == id).map(full)
}

pub fn accounts_for_host(host: &str) -> Vec<Account> {
    let h = norm_host(host);
    accounts().into_iter().filter(|a| a.host == h).collect()
}

/// The account the repo uses for `host`: chosen explicitly, or the only one for that host.
/// Returns (account, picked automatically).
pub fn resolve_account(repo: Option<&str>, host: &str) -> (Option<FullAccount>, bool) {
    let h = norm_host(host);
    let s = read();
    let chosen = repo.and_then(|r| s.repo_accounts.get(r)).and_then(|m| m.get(&h));
    if chosen.map(String::as_str) == Some(SYSTEM) {
        return (None, false);
    }
    if let Some(a) = chosen.and_then(|c| s.accounts.iter().find(|a| &a.id == c)) {
        return (Some(full(a)), false);
    }
    let candidates: Vec<&StoredAccount> = s.accounts.iter().filter(|a| a.host == h).collect();
    if candidates.len() == 1 {
        return (Some(full(candidates[0])), true);
    }
    (None, false)
}

pub fn set_repo_account(repo: &str, host: &str, account_id: Option<&str>) -> Result<()> {
    update(|s| {
        let h = norm_host(host);
        let m = s.repo_accounts.entry(repo.to_string()).or_default();
        match account_id {
            Some(id) => {
                m.insert(h, id.to_string());
            }
            None => {
                m.remove(&h);
            }
        }
        Ok(())
    })
}

pub fn repo_account_map(repo: &str) -> HashMap<String, String> {
    read().repo_accounts.remove(repo).unwrap_or_default()
}

// ---------------------------------------------------------------- workspaces & tabs

pub fn workspaces() -> Vec<Workspace> {
    read().workspaces
}

pub fn save_workspace(id: Option<String>, name: &str, repos: Vec<String>) -> Result<Workspace> {
    update(|s| {
        let mut unique: Vec<String> = Vec::new();
        for r in repos {
            if !unique.contains(&r) {
                unique.push(r);
            }
        }
        let name = match name.trim() {
            "" => "Workspace".to_string(),
            n => n.to_string(),
        };
        let ws = Workspace { id: id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string()), name, repos: unique };
        match s.workspaces.iter_mut().find(|x| x.id == ws.id) {
            Some(slot) => *slot = ws.clone(),
            None => s.workspaces.push(ws.clone()),
        }
        Ok(ws)
    })
}

pub fn delete_workspace(id: &str) -> Result<()> {
    update(|s| {
        s.workspaces.retain(|x| x.id != id);
        Ok(())
    })
}

pub fn tabs() -> Tabs {
    read().tabs
}

pub fn set_tabs(t: Tabs) -> Result<()> {
    update(|s| {
        s.tabs = t;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn hosts_and_palette() {
        assert_eq!(norm_host(" HTTPS://user@GitHub.com/org "), "github.com");
        assert_eq!(norm_host("git@gitlab.example:2222"), "gitlab.example");
        let p = sanitize_palette(Some(&json!({ "accent": "#AABBCC", "bg": "red", "text": "#12345" })));
        assert_eq!(Value::Object(p), json!({ "accent": "#aabbcc" }));
    }

    #[test]
    fn prefs_defaults_and_clamps() {
        let p = prefs_of(serde_json::from_value::<Map<String, Value>>(json!({ "theme": "neon", "zoom": 9, "submodules": "x" })).as_ref().unwrap());
        assert_eq!(p.theme, "light");
        assert_eq!(p.zoom, 4.0);
        assert_eq!(p.submodules, "auto");
        assert_eq!(p.auto_stash, crate::git::AutoStash::Carry);
    }

    #[test]
    fn electron_tokens_are_unreadable() {
        let a = StoredAccount { id: "x".into(), token: "c2VjcmV0".into(), encrypted: true, ..Default::default() };
        assert!(!to_public(&a).has_token);
        assert_eq!(token_of(&a), None);
        let plain = StoredAccount { encrypted: false, ..a };
        assert_eq!(token_of(&plain).as_deref(), Some("secret"));
    }
}
