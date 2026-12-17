//! Path helpers: WSL2 UNC paths (port of src/shared/wsl.ts) and the bits of Node's
//! `path` module the git layer relies on.
//!
//! Windows sees a distro's files as `\\wsl.localhost\Ubuntu\home\mez\app` (or the older
//! `\\wsl$\Ubuntu\...`) while git inside the distro sees `/home/mez/app`.

use regex::Regex;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WslPath {
    pub distro: String,
    /// path inside the distro, always starting with "/"
    pub linux: String,
}

static UNC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:\\\\|//)(?:wsl\$|wsl\.localhost)[\\/]([^\\/]+)(?:[\\/](.*))?$").unwrap()
});

pub fn parse_wsl_path(p: &str) -> Option<WslPath> {
    let m = UNC.captures(p.trim())?;
    let rest = m.get(2).map_or("", |x| x.as_str()).replace('\\', "/");
    let rest = rest.trim_end_matches('/');
    Some(WslPath { distro: m[1].to_string(), linux: format!("/{rest}") })
}

pub fn is_wsl_path(p: &str) -> bool {
    UNC.is_match(p.trim())
}

/// Canonical Windows form: `\\wsl.localhost\<distro>\<path>`
pub fn to_unc(distro: &str, linux: &str) -> String {
    let rest = linux.trim_start_matches('/').trim_end_matches('/').replace('/', "\\");
    if rest.is_empty() {
        format!("\\\\wsl.localhost\\{distro}")
    } else {
        format!("\\\\wsl.localhost\\{distro}\\{rest}")
    }
}

/// Normalise any `\\wsl$` / `\\wsl.localhost` / forward-slash variant to the canonical form.
pub fn normalize_wsl_path(p: &str) -> String {
    match parse_wsl_path(p) {
        Some(w) => to_unc(&w.distro, &w.linux),
        None => p.to_string(),
    }
}

/// `C:\Users\mez\.ssh\id` → `/mnt/c/Users/mez/.ssh/id` (what `wslpath -u` does for drive paths).
pub fn windows_to_mnt(p: &str) -> Option<String> {
    static DRIVE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([a-zA-Z]):[\\/](.*)$").unwrap());
    let m = DRIVE.captures(p)?;
    Some(format!("/mnt/{}/{}", m[1].to_lowercase(), m[2].replace('\\', "/")))
}

/// Node's `path.posix.normalize`: resolves `.` and `..` segments, keeps a leading `/`.
pub fn posix_normalize(p: &str) -> String {
    let abs = p.starts_with('/');
    let mut out: Vec<&str> = Vec::new();
    for seg in p.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if out.last().is_some_and(|s| *s != "..") {
                    out.pop();
                } else if !abs {
                    out.push("..");
                }
            }
            s => out.push(s),
        }
    }
    let body = out.join("/");
    let trailing = p.ends_with('/') && !body.is_empty();
    match (abs, body.is_empty()) {
        (true, _) => format!("/{body}{}", if trailing { "/" } else { "" }),
        (false, true) => ".".to_string(),
        (false, false) => format!("{body}{}", if trailing { "/" } else { "" }),
    }
}

/// Node's `path.posix.join`.
pub fn posix_join(parts: &[&str]) -> String {
    let joined = parts.iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join("/");
    if joined.is_empty() {
        ".".into()
    } else {
        posix_normalize(&joined)
    }
}

pub fn posix_dirname(p: &str) -> String {
    let t = p.trim_end_matches('/');
    match t.rfind('/') {
        Some(0) => "/".into(),
        Some(i) => t[..i].into(),
        None => ".".into(),
    }
}

/// A repo-relative path is safe when it stays inside the repo.
pub fn safe_rel(path: &str) -> Result<String, String> {
    let norm = posix_normalize(&path.replace('\\', "/"));
    if norm.starts_with("../") || norm == ".." || norm.starts_with('/') || is_drive_path(&norm) {
        return Err("Path is outside the repository".into());
    }
    Ok(norm)
}

pub fn is_drive_path(p: &str) -> bool {
    let b = p.as_bytes();
    b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
}

/// Native path with the platform's separators (Node's `path.resolve` for an absolute path).
pub fn native(p: &str) -> String {
    if cfg!(windows) {
        p.replace('/', "\\")
    } else {
        p.to_string()
    }
}

/// Path for the filesystem. Windows opens `\\wsl.localhost` paths directly; tests map them to a folder.
pub fn fs_path(p: &str) -> PathBuf {
    if let Ok(root) = std::env::var("SQUIDGIT_TEST_WSL_ROOT") {
        if let Some(w) = parse_wsl_path(p) {
            return Path::new(&root).join(w.linux.trim_start_matches('/'));
        }
    }
    PathBuf::from(p)
}

/// Join a repo path with a repo-relative path.
pub fn repo_join(repo: &str, rel: &str) -> String {
    match parse_wsl_path(repo) {
        Some(w) => to_unc(&w.distro, &posix_join(&[&w.linux, rel])),
        None => Path::new(repo).join(native(rel)).to_string_lossy().into_owned(),
    }
}

pub fn parent_dir(p: &str) -> String {
    match parse_wsl_path(p) {
        Some(w) => to_unc(&w.distro, &posix_dirname(&w.linux)),
        None => Path::new(p).parent().map_or_else(|| p.to_string(), |d| d.to_string_lossy().into_owned()),
    }
}

/// Last path segment (Node's `path.basename`), for either separator.
pub fn basename(p: &str) -> String {
    p.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().unwrap_or("").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wsl_paths() {
        let w = parse_wsl_path(r"\\wsl$\Ubuntu\home\mez\app\").unwrap();
        assert_eq!(w, WslPath { distro: "Ubuntu".into(), linux: "/home/mez/app".into() });
        assert_eq!(parse_wsl_path("//wsl.localhost/Debian").unwrap().linux, "/");
        assert!(parse_wsl_path(r"C:\code").is_none());
        assert_eq!(to_unc("Ubuntu", "/home/mez/"), r"\\wsl.localhost\Ubuntu\home\mez");
        assert_eq!(normalize_wsl_path("//wsl$/Ubuntu/x"), r"\\wsl.localhost\Ubuntu\x");
        assert_eq!(windows_to_mnt(r"C:\Users\mez\.ssh\id").unwrap(), "/mnt/c/Users/mez/.ssh/id");
    }

    #[test]
    fn normalize() {
        assert_eq!(posix_normalize("a/./b/../c"), "a/c");
        assert_eq!(posix_normalize("../x"), "../x");
        assert_eq!(posix_normalize("/a/../../b"), "/b");
        assert_eq!(posix_join(&["/home/mez", "src/../x.txt"]), "/home/mez/x.txt");
        assert!(safe_rel("a/../../etc").is_err());
        assert!(safe_rel("C:/x").is_err());
        assert_eq!(safe_rel(r"src\main.rs").unwrap(), "src/main.rs");
        assert_eq!(basename("https://h/o/r.git/"), "r.git");
    }
}
