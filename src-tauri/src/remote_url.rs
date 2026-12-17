//! Parse git remote URLs (ssh, scp-like, https) into host + project path
//! (port of src/shared/remoteUrl.ts).

use regex::Regex;
use std::sync::LazyLock;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteUrl {
    pub host: String,
    pub path: String,
}

pub fn parse_remote_url(url: &str) -> Option<RemoteUrl> {
    let u = url.trim();
    // scp-like: git@github.com:owner/repo.git (the TS regex's (?!\/) is checked by hand)
    static SCP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:[^@/]+@)?([^:/]+):(.+?)(?:\.git)?/?$").unwrap());
    if !u.contains("://") {
        if let Some(m) = SCP.captures(u) {
            if !m[2].starts_with('/') {
                return Some(RemoteUrl { host: m[1].to_lowercase(), path: m[2].to_string() });
            }
        }
    }
    // scheme://[user@]host[:port]/path
    static URL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^[a-zA-Z][a-zA-Z0-9+.-]*://(?:[^@/]*@)?(\[[^\]]+\]|[^:/?#]+)(?::\d*)?(/[^?#]*)?").unwrap());
    let m = URL.captures(u)?;
    let host = m[1].to_lowercase();
    let mut path = m.get(2).map_or("", |p| p.as_str()).trim_start_matches('/').to_string();
    if let Some(p) = path.strip_suffix(".git/").or_else(|| path.strip_suffix(".git")) {
        path = p.to_string();
    }
    let path = path.trim_end_matches('/').to_string();
    if host.is_empty() || path.is_empty() {
        return None;
    }
    Some(RemoteUrl { host, path })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(u: &str) -> Option<(String, String)> {
        parse_remote_url(u).map(|r| (r.host, r.path))
    }

    #[test]
    fn parses() {
        assert_eq!(p("git@github.com:Owner/Repo.git"), Some(("github.com".into(), "Owner/Repo".into())));
        assert_eq!(p("https://GitLab.com/group/sub/proj.git"), Some(("gitlab.com".into(), "group/sub/proj".into())));
        assert_eq!(p("ssh://git@host.example:2222/a/b.git"), Some(("host.example".into(), "a/b".into())));
        assert_eq!(p("https://x-token@github.com/o/r/"), Some(("github.com".into(), "o/r".into())));
        assert_eq!(p("/local/path"), None);
        assert_eq!(p("https://github.com/"), None);
    }
}
