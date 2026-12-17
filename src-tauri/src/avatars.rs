//! Author photos for the commit graph: Gravatar (by email hash) or the GitHub avatar for
//! GitHub "noreply" commit emails (port of src/main/avatars.ts). Results, including "no
//! photo", are cached on disk so each email is looked up at most once a week.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use regex::Regex;
use sha1::{Digest, Sha1};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, SystemTime};
use tokio::sync::OnceCell;

const WEEK: Duration = Duration::from_secs(7 * 24 * 3600);

/// email → lookup shared by concurrent callers and kept for the session
static CACHE: LazyLock<Mutex<HashMap<String, Arc<OnceCell<Option<String>>>>>> = LazyLock::new(Default::default);

fn dir() -> PathBuf {
    let d = crate::settings::user_data().join("avatars");
    let _ = std::fs::create_dir_all(&d);
    d
}

fn urls_for(email: &str) -> Vec<String> {
    static GH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:(\d+)\+)?([^@]+)@users\.noreply\.github\.com$").unwrap());
    let e = email.trim().to_lowercase();
    let mut urls = Vec::new();
    // 12345+name@users.noreply.github.com or name@users.noreply.github.com
    if let Some(m) = GH.captures(&e) {
        urls.push(match m.get(1) {
            Some(id) => format!("https://avatars.githubusercontent.com/u/{}?s=96", id.as_str()),
            None => format!("https://github.com/{}.png?size=96", &m[2]),
        });
    }
    urls.push(format!("https://www.gravatar.com/avatar/{:x}?s=96&d=404", md5::compute(e.as_bytes())));
    urls
}

async fn download(client: &reqwest::Client, url: &str) -> Option<String> {
    let res = client.get(url).header("User-Agent", "Squidgit").timeout(Duration::from_secs(5)).send().await.ok()?;
    if !res.status().is_success() {
        return None;
    }
    let kind = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("image/png").to_string();
    if !kind.starts_with("image/") {
        return None;
    }
    let bytes = res.bytes().await.ok()?;
    Some(format!("data:{kind};base64,{}", B64.encode(&bytes)))
}

async fn lookup(client: &reqwest::Client, email: &str) -> Option<String> {
    let key = format!("{:x}", Sha1::digest(email.trim().to_lowercase().as_bytes()));
    let file = dir().join(format!("{key}.txt"));
    let fresh = std::fs::metadata(&file)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| SystemTime::now().duration_since(t).ok())
        .is_some_and(|age| age < WEEK);
    if fresh {
        if let Ok(v) = std::fs::read_to_string(&file) {
            return (v != "none").then_some(v);
        }
    }
    let mut found = None;
    for u in urls_for(email) {
        found = download(client, &u).await;
        if found.is_some() {
            break;
        }
    }
    let _ = std::fs::write(&file, found.as_deref().unwrap_or("none"));
    found
}

/// Photos for the given emails (data: URLs), None where none exists. Four lookups at a time.
pub async fn avatars(emails: Vec<String>) -> HashMap<String, Option<String>> {
    let mut todo: Vec<String> = Vec::new();
    for e in emails.iter().filter(|e| !e.is_empty()).map(|e| e.trim().to_lowercase()) {
        if !todo.contains(&e) {
            todo.push(e);
        }
    }
    let client = reqwest::Client::new();
    let sem = Arc::new(tokio::sync::Semaphore::new(4));
    let mut tasks = Vec::new();
    for e in todo {
        let cell = CACHE.lock().unwrap_or_else(|x| x.into_inner()).entry(e.clone()).or_default().clone();
        let (client, sem) = (client.clone(), sem.clone());
        tasks.push(tokio::spawn(async move {
            let v = cell
                .get_or_init(|| async {
                    let _permit = sem.acquire().await;
                    lookup(&client, &e).await
                })
                .await
                .clone();
            (e, v)
        }));
    }
    let mut out = HashMap::new();
    for t in tasks {
        if let Ok((e, v)) = t.await {
            out.insert(e, v);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls() {
        let u = urls_for("123+mez@users.noreply.github.com");
        assert_eq!(u[0], "https://avatars.githubusercontent.com/u/123?s=96");
        assert_eq!(urls_for("Mez@users.noreply.github.com")[0], "https://github.com/mez.png?size=96");
        // Gravatar hashes the trimmed, lower-cased email
        let g = urls_for(" T@Example.com ");
        assert_eq!(g, urls_for("t@example.com"));
        let hash = g[0].strip_prefix("https://www.gravatar.com/avatar/").unwrap().split('?').next().unwrap();
        assert!(hash.len() == 32 && hash.chars().all(|c| c.is_ascii_hexdigit()));
    }
}
